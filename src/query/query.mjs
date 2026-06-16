// ============================================================
// query() — 核心查询函数
//
// 输入: messages + systemPrompt + tools
// 输出: AsyncGenerator 事件流
//
// 流程:
//   1. 计算 Token 数量
//   2. 调用 streamWithProvider()（API 请求）
//   3. 处理流式响应
//   4. 提取 tool_use / text 块
//   5. 返回最终结果
// ============================================================

import { streamWithProvider } from '../services/providers.mjs'
import { proxyStream } from '../proxy/proxyStream.mjs'
import { estimateMessagesTokens } from './tokenCounter.mjs'
import { createAssistantMessage } from './messageUtils.mjs'
import { assertSafeToolName, assertSafeToolUseId } from '../utils/extensionNames.mjs'

export function textFromFinalMessage(message) {
  if (!Array.isArray(message?.content)) return ''
  return message.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('')
}

function parseToolInput(rawInput, toolName, toolId) {
  try {
    const parsed = JSON.parse(rawInput || '{}')
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const label = toolName ? ` "${toolName}"` : ''
      const id = toolId ? ` (${toolId})` : ''
      throw new Error(`Tool input must be an object for tool${label}${id}`)
    }
    return parsed
  } catch (err) {
    if (err.message?.startsWith('Tool input must be an object')) throw err
    const label = toolName ? ` "${toolName}"` : ''
    const id = toolId ? ` (${toolId})` : ''
    throw new Error(`Invalid JSON arguments for tool${label}${id}: ${err.message}`)
  }
}

/**
 * 核心查询函数
 *
 * @param {Object} params
 * @param {Array} params.messages - 规范化后的 API 消息
 * @param {string} params.systemPrompt - 系统提示词
 * @param {Array} params.tools - 工具列表
 * @param {string} params.providerKey - 提供商 key
 * @param {string} params.model - 模型名
 * @param {number} params.maxTokens - 最大输出 token
 * @param {Object} params.provider - 提供商配置
 * @param {AbortSignal} [params.signal] - 中断信号
 *
 * @yields {{ type: string, data: any }} 流式事件
 *
 * @returns {{ assistantMessage, toolUseBlocks, stopReason, usage }}
 */
export async function* query({ messages, systemPrompt, tools, providerKey, model, maxTokens, provider, signal }) {
  // 1. Token 预估
  const inputTokens = estimateMessagesTokens(messages)

  // 2. 调用 API（流式）
  const textParts = []
  const toolUseById = new Map()
  const toolUseOrder = []
  const toolUseBlocks = []
  let stopReason = null
  let usage = null
  let finalMessage = null

  // P2.1：协议翻译代理 + 引擎级 failover。CHOVY_PROXY 默认开启（=0 关闭走直连）。
  // proxyStream 在首个实质事件前遇瞬时错误时 failover 到备用 provider，冷却期内跳过。
  // 它透传 streamWithProvider 的所有事件，并额外发 proxy:failover 元事件。
  const useProxy = process.env.CHOVY_PROXY !== '0'
  const stream = useProxy
    ? proxyStream({ providerKey, model, messages, systemPrompt, tools, maxTokens, provider, signal })
    : streamWithProvider({ providerKey, model, messages, systemPrompt, tools, maxTokens, provider, signal })

  for await (const event of stream) {
    // proxy:failover 是元事件（记录用），不影响消息累积
    if (event.type === 'proxy:failover') {
      yield event
      continue
    }
    switch (event.type) {
      case 'text_start':
        break

      case 'text_delta':
        textParts.push(event.data.text)
        yield { type: 'text_delta', data: event.data }
        break

      // D5：推理/思考块透传。provider 流（或 proxy 转换）发出 thinking_* 事件时，
      // query.mjs 透传给上层（QueryEngine → TUI）。当前多数 provider 未发出，
      // 但 GLM/Kimi/MiniMax 的 OpenAI-compatible 协议在 reasoning 字段里携带推理，
      // 由 transforms.mjs 解析为 thinking_delta。
      case 'thinking_start':
        yield { type: 'thinking_start', data: event.data || {} }
        break

      case 'thinking_delta':
        yield { type: 'thinking_delta', data: event.data }
        break

      case 'thinking_stop':
        yield { type: 'thinking_stop', data: event.data || {} }
        break

      case 'tool_use_start':
        assertSafeToolUseId(event.data.id, 'Query tool use id')
        assertSafeToolName(event.data.name, 'Query tool use name')
        toolUseById.set(event.data.id, { id: event.data.id, name: event.data.name, input: '', completed: false })
        toolUseOrder.push(event.data.id)
        yield { type: 'tool_use_start', data: event.data }
        break

      case 'input_json_delta':
        if (event.data.id && toolUseById.has(event.data.id)) {
          toolUseById.get(event.data.id).input += event.data.partial
        } else if (toolUseOrder.length) {
          const lastId = toolUseOrder[toolUseOrder.length - 1]
          toolUseById.get(lastId).input += event.data.partial
        }
        break

      case 'content_block_stop':
        for (const id of toolUseOrder) {
          const currentToolUse = toolUseById.get(id)
          if (!currentToolUse || currentToolUse.completed) continue
          currentToolUse.input = parseToolInput(currentToolUse.input, currentToolUse.name, currentToolUse.id)
          toolUseBlocks.push({ id: currentToolUse.id, name: currentToolUse.name, input: currentToolUse.input })
          currentToolUse.completed = true
          break
        }
        break

      case 'stop':
        stopReason = event.data.reason
        break

      case 'usage':
        usage = event.data
        break

      case 'message_complete':
        finalMessage = event.data
        // 消息完成，但不在此处构建（下面统一处理）
        break

      case 'aborted':
        yield { type: 'aborted', data: null }
        return {
          assistantMessage: null,
          toolUseBlocks: [],
          stopReason: 'aborted',
          usage,
          aborted: true,
        }
    }
  }

  // 3. 构建助手消息
  const content = []
  const currentText = textParts.length > 0
    ? textParts.join('')
    : Array.isArray(finalMessage?.content) ? textFromFinalMessage(finalMessage) : ''
  if (currentText) content.push({ type: 'text', text: currentText })
  for (const tb of toolUseBlocks) {
    content.push({ type: 'tool_use', id: tb.id, name: tb.name, input: tb.input })
  }

  const assistantMessage = content.length > 0
    ? createAssistantMessage(content)
    : null

  // 4. 返回完整结果
  return {
    assistantMessage,
    toolUseBlocks,
    stopReason,
    usage,
    inputTokens,
    outputTokens: usage?.outputTokens || usage?.output_tokens || usage?.completion_tokens || 0,
  }
}
