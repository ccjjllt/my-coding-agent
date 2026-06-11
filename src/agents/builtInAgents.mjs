// ============================================================
// 内置 Agent 注册表 — getBuiltInAgents()
// ============================================================

import { exploreAgent } from './built-in/exploreAgent.mjs'
import { planAgent } from './built-in/planAgent.mjs'
import { verificationAgent } from './built-in/verificationAgent.mjs'
import { generalPurposeAgent } from './built-in/generalPurposeAgent.mjs'
import { claudeCodeGuideAgent } from './built-in/claudeCodeGuideAgent.mjs'
import { statuslineSetupAgent } from './built-in/statuslineSetupAgent.mjs'

/**
 * 获取所有内置 Agent 定义
 * 条件包含：general-purpose 和 statusline-setup 始终包含
 *           Explore 和 Plan 始终包含（外部用户）
 *           claude-code-guide 始终包含
 *           verification 始终包含
 * @returns {Array} 内置 Agent 定义数组
 */
export function getBuiltInAgents() {
  const agents = []

  // 始终包含
  agents.push(generalPurposeAgent)
  agents.push(statuslineSetupAgent)

  // Explore 和 Plan — 始终对非内部用户启用
  agents.push(exploreAgent)
  agents.push(planAgent)

  // 文档查询 Agent
  agents.push(claudeCodeGuideAgent)

  // 验证 Agent — 始终启用
  agents.push(verificationAgent)

  return agents
}

/**
 * 获取指定类型的内置 Agent
 * @param {string} agentType - Agent 类型名
 * @returns {object|undefined}
 */
export function getBuiltInAgent(agentType) {
  return getBuiltInAgents().find(a => a.agentType === agentType)
}

/**
 * 列出所有可用的 Agent 类型
 * @returns {string[]}
 */
export function listAgentTypes() {
  return getBuiltInAgents().map(a => a.agentType)
}
