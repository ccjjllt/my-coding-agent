// ============================================================
// runAgent — Agent 执行引擎（异步生成器）
// ============================================================

import { v4 as uuidv4 } from 'uuid'
import { resolveAgentTools } from './agentToolUtils.mjs'
import { getBuiltInAgent } from './builtInAgents.mjs'
import { ONE_SHOT_BUILTIN_AGENT_TYPES, MODEL_ALIASES } from './constants.mjs'
import { loadAgentMemoryPrompt } from './memory/agentMemory.mjs'
import { PermissionContext } from '../services/permission.mjs'
import { buildAgentPrompt } from '../system-prompt/builder.mjs'
import { QueryEngine } from '../query/QueryEngine.mjs'
import { getAllTools } from '../tools/index.mjs'
import { findConfiguredProvider, PROVIDERS } from '../services/providers.mjs'

/**
 * 创建 Agent ID
 */
function createAgentId() {
  return uuidv4().slice(0, 8)
}

/**
 * 解析 Agent 的模型
 * @param {string} model - 模型名或别名
 * @param {string} parentModel - 父 Agent 的模型（用于 'inherit'）
 * @returns {string}
 */
export function resolveAgentModel(model, parentModel) {
  if (!model || model === 'inherit') return parentModel
  return MODEL_ALIASES[model] || model
}

/**
 * 构建 Agent 的系统提示词
 * @param {object} agentDef - Agent 定义
 * @param {object} options
 * @returns {string}
 */
function buildAgentSystemPrompt(agentDef, options = {}) {
  const parts = []

  // 使用新 system-prompt 模块构建 Agent 提示词
  const agentSpecificPrompt = agentDef.getSystemPrompt ? agentDef.getSystemPrompt() : ''
  const agentTools = options.tools || []

  const basePrompt = buildAgentPrompt(agentSpecificPrompt, agentTools, {
    cwd: options.cwd || process.cwd(),
    omitClaudeMd: agentDef.omitClaudeMd || false,
  })
  parts.push(basePrompt)

  // Agent 记忆（跳过内置 Agent）
  if (agentDef.source !== 'built-in' && options.cwd) {
    const memoryPrompt = loadAgentMemoryPrompt(agentDef.agentType, options.cwd)
    if (memoryPrompt) parts.push(memoryPrompt)
  }

  return parts.join('\n\n')
}

/**
 * runAgent — Agent 执行核心
 *
 * 异步生成器，流式返回事件：
 * - text_delta: 文本增量
 * - tool_use_start: 工具调用开始
 * - tool_result: 工具调用结果
 * - message_complete: 消息完成
 * - agent_complete: Agent 执行完成
 *
 * @param {object} params
 * @param {string} params.prompt - 用户输入
 * @param {object} params.agentDef - Agent 定义
 * @param {object[]} params.parentMessages - 父 Agent 的消息历史
 * @param {string} params.parentModel - 父 Agent 的模型
 * @param {string} params.cwd - 工作目录
 * @param {function} params.onProgress - 进度回调
 * @param {number} params.maxTurns - 最大轮数
 * @param {object} params.provider - 提供商配置
 * @param {string} params.providerKey - 提供商键名
 * @yields {object} 事件
 */
export async function* runAgent({
  prompt,
  agentDef,
  parentMessages = [],
  parentModel = 'claude-sonnet-4-20250514',
  cwd = process.cwd(),
  onProgress,
  maxTurns,
  provider,
  providerKey,
}) {
  const agentId = createAgentId()
  const agentMaxTurns = maxTurns || agentDef.maxTurns || 30

  // 1. 解析模型
  const model = resolveAgentModel(agentDef.model, parentModel)

  // 2. 解析提供商
  const configured = findConfiguredProvider()
  const finalProvider = provider || configured?.provider || PROVIDERS.anthropic
  const finalProviderKey = providerKey || configured?.providerKey || 'anthropic'

  // 3. 解析工具
  const allTools = getAllTools()
  const isCustom = agentDef.source !== 'built-in'
  const isAsync = agentDef.background === true
  const agentTools = resolveAgentTools(allTools, agentDef, {
    isCustomAgent: isCustom,
    isAsync,
  })

  // 4. 构建系统提示词
  const systemPrompt = buildAgentSystemPrompt(agentDef, { cwd, agentId, tools: filteredTools })

  // 5. 权限上下文
  const permissionMode = agentDef.permissionMode || 'bypass'
  const permissionCtx = new PermissionContext(permissionMode)

  // 6. 构建消息历史
  const messages = []

  // 对于一次性 Agent（Explore/Plan），不传入父消息以省 token
  const isOneShot = ONE_SHOT_BUILTIN_AGENT_TYPES.includes(agentDef.agentType)

  if (!isOneShot && parentMessages.length > 0) {
    // 过滤不完整的 tool_use 调用
    for (const msg of parentMessages) {
      if (msg.role === 'assistant' && msg.content) {
        const filtered = Array.isArray(msg.content)
          ? msg.content.filter(block => {
              if (block.type === 'tool_use') return false
              if (block.type === 'tool_result') return false
              return true
            })
          : msg.content

        if (filtered.length > 0) {
          messages.push({ ...msg, content: filtered })
        }
      } else {
        messages.push(msg)
      }
    }
  }

  // 添加用户提示
  messages.push({ role: 'user', content: prompt })

  // 7. 创建 QueryEngine
  const engine = new QueryEngine({
    tools: agentTools,
    cwd,
    model,
    providerKey: finalProviderKey,
    provider: finalProvider,
    permissionCtx,
    maxTurns: agentMaxTurns,
  })

  // 8. 流式执行
  let totalText = ''
  let toolCalls = 0

  try {
    for await (const event of engine.submitMessage(prompt, {
      messages: isOneShot ? undefined : messages,
      systemPrompt,
    })) {
      switch (event.type) {
        case 'text_delta':
          totalText += event.data.text
          yield { type: 'text_delta', data: event.data, agentId }
          break

        case 'tool_use_start':
          toolCalls++
          yield { type: 'tool_use_start', data: event.data, agentId }
          break

        case 'tool_result':
          yield { type: 'tool_result', data: event.data, agentId }
          break

        case 'message_complete':
          yield { type: 'message_complete', data: event.data, agentId }
          break

        case 'usage':
          yield { type: 'usage', data: event.data, agentId }
          break
      }

      if (onProgress) onProgress(event)
    }
  } catch (err) {
    yield {
      type: 'agent_error',
      data: { error: err.message, agentId },
      agentId,
    }
    return
  }

  // 9. 收集结果
  const stats = engine.getStats()

  yield {
    type: 'agent_complete',
    data: {
      output: totalText || '(no output)',
      agentId,
      agentType: agentDef.agentType,
      toolCalls,
      turns: stats.turnCount,
      tokens: stats.totalInputTokens + stats.totalOutputTokens,
      model,
    },
    agentId,
  }
}

/**
 * 同步执行 Agent — 收集所有事件，返回最终结果
 * @param {object} params - 同 runAgent
 * @returns {Promise<{output: string, metadata: object}>}
 */
export async function runAgentSync(params) {
  let output = ''
  let metadata = {}

  for await (const event of runAgent(params)) {
    if (event.type === 'text_delta') {
      output += event.data.text
    }
    if (event.type === 'agent_complete') {
      metadata = event.data
    }
    if (event.type === 'agent_error') {
      return {
        output: `Agent error: ${event.data.error}`,
        metadata: { isError: true },
        isError: true,
      }
    }
  }

  return { output, metadata }
}
