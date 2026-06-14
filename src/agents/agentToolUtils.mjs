// ============================================================
// Agent 工具过滤 — resolveAgentTools, filterToolsForAgent
// ============================================================

import {
  ALL_AGENT_DISALLOWED_TOOLS,
  CUSTOM_AGENT_DISALLOWED_TOOLS,
  ASYNC_AGENT_ALLOWED_TOOLS,
} from './constants.mjs'

/**
 * 为 Agent 解析最终的工具列表
 * 1. 从全局工具池开始
 * 2. 移除 ALL_AGENT_DISALLOWED_TOOLS
 * 3. 移除自定义 Agent 的额外禁止工具
 * 4. 移除 Agent 自身的 disallowedTools
 * 5. 如果 tools 是 ['*']，返回剩余所有工具
 * 6. 否则只返回 tools 中列出的工具
 *
 * @param {object[]} allTools - 全局工具池
 * @param {object} agentDef - Agent 定义
 * @param {object} options
 * @param {boolean} options.isCustomAgent - 是否为自定义 Agent
 * @param {boolean} options.isAsync - 是否为异步 Agent
 * @returns {object[]}
 */
export function resolveAgentTools(allTools, agentDef, options = {}) {
  const { isCustomAgent = false, isAsync = false } = options

  // 第一步：过滤全局禁止的工具
  let tools = filterToolsForAgent(allTools, { isCustomAgent, isAsync })

  // 第二步：移除 Agent 自身禁止的工具
  if (agentDef.disallowedTools?.length) {
    const disallowed = new Set(agentDef.disallowedTools)
    tools = tools.filter(t => !disallowed.has(t.name))
  }

  // 第三步：根据 tools 列表筛选
  if (agentDef.tools?.length && !(agentDef.tools.length === 1 && agentDef.tools[0] === '*')) {
    const allowed = new Set(agentDef.tools)
    tools = tools.filter(t => allowed.has(t.name))
  }

  return tools
}

/**
 * 从工具池中移除所有 Agent 禁止的工具
 * @param {object[]} tools - 工具池
 * @param {object} options
 * @param {boolean} options.isCustomAgent
 * @param {boolean} options.isAsync
 * @returns {object[]}
 */
export function filterToolsForAgent(tools, options = {}) {
  const { isCustomAgent = false, isAsync = false } = options

  const disallowed = new Set(ALL_AGENT_DISALLOWED_TOOLS)

  // 自定义 Agent 额外禁止
  if (isCustomAgent) {
    for (const name of CUSTOM_AGENT_DISALLOWED_TOOLS) {
      disallowed.add(name)
    }
  }

  // 异步 Agent 只允许特定工具
  if (isAsync) {
    const allowed = new Set(ASYNC_AGENT_ALLOWED_TOOLS)
    return tools.filter(t => allowed.has(t.name))
  }

  return tools.filter(t => !disallowed.has(t.name))
}

/**
 * 完成 Agent 工具调用 — 格式化最终输出
 * @param {object} result - Agent 执行结果
 * @returns {object} 格式化后的结果
 */
export function finalizeAgentTool(result) {
  const { output, metadata = {}, isError = false } = result

  // 格式化元数据摘要
  const metaLines = []
  if (metadata.toolCalls) metaLines.push(`tools:${metadata.toolCalls}`)
  if (metadata.turns) metaLines.push(`turns:${metadata.turns}`)
  if (metadata.tokens) metaLines.push(`tokens:${formatTokens(metadata.tokens)}`)

  const metaSummary = metaLines.length ? `\n[${metaLines.join(' · ')}]` : ''

  return {
    output: `${output}${metaSummary}`,
    isError,
  }
}

/**
 * 格式化 token 数量（如 12.3k）
 */
function formatTokens(n) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

/**
 * E2：合并 base 与 override 代理定义（此前在 Coordinator.mjs 与 AgentTool.mjs
 * 各有一份完全相同的拷贝，维护漂移风险）。统一在此导出，两处 import。
 * @param {object} base
 * @param {object} override
 * @returns {object}
 */
export function mergeAgentDef(base, override) {
  if (!override) return base
  if (!base) return override
  return {
    ...base,
    ...override,
    agentType: base.agentType || override.agentType,
    whenToUse: override.whenToUse || override.description || base.whenToUse || '',
    getSystemPrompt: override.hasPrompt ? override.getSystemPrompt : base.getSystemPrompt,
    tools: override.tools || base.tools,
    disallowedTools: override.disallowedTools || base.disallowedTools,
  }
}
