// ============================================================
// 内置 Agent 注册表 — getBuiltInAgents()
//
// 这是 Chovy 当前运行时使用的内置 Agent 注册表。
// 被 SpawnManager / Coordinator / ComposeTool / runAgent / loadAgentsDir
// / agents/index.mjs 直接消费。
//
// 注意：仓库中还存在另一份历史并存文件 src/agents/builtin-agents.mjs
// （小写 i），那份只服务 agent-index.mjs 的兼容导出面，未被任何
// 产品代码 import，仅有自测覆盖。两份名称在大小写敏感文件系统上
// 是两个不同模块，但在 Windows 等不敏感系统上极易混淆——禁止互相
// 引用，新增内置 Agent 一律改本文件。
// ============================================================

import { exploreAgent } from './built-in/exploreAgent.mjs'
import { planAgent } from './built-in/planAgent.mjs'
import { verificationAgent } from './built-in/verificationAgent.mjs'
import { generalPurposeAgent } from './built-in/generalPurposeAgent.mjs'
import { chovyCodeGuideAgent } from './built-in/chovyCodeGuideAgent.mjs'
import { statuslineSetupAgent } from './built-in/statuslineSetupAgent.mjs'

/**
 * 获取所有内置 Agent 定义
 * 条件包含：general-purpose 和 statusline-setup 始终包含
 *           Explore 和 Plan 始终包含（外部用户）
 *           chovy-code-guide 始终包含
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
  agents.push(chovyCodeGuideAgent)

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
