// ============================================================
// Agents 模块 �?统一导出
// ============================================================

export {
  AgentMode,
  AgentRegistry,
  getAgentRegistry,
  resetAgentRegistry,
} from './AgentRegistry.mjs'

export {
  AgentLoader,
  fromJSON,
  fromMarkdown,
} from './AgentLoader.mjs'

export {
  buildAgent,
  planAgent,
  generalAgent,
  exploreAgent,
  compactionAgent,
  titleAgent,
  summaryAgent,
  getBuiltinAgents,
  getVisibleBuiltinAgents,
  getPrimaryAgents,
  getSubagentAgents,
} from './builtin-agents.mjs'

import { AgentRegistry } from './AgentRegistry.mjs'
import { AgentLoader } from './AgentLoader.mjs'
import { getBuiltinAgents } from './builtin-agents.mjs'

// 单例
let _registry = null
let _loader = null

/**
 * 获取代理注册表单�? */
export function getAgentRegistryInstance() {
  if (!_registry) {
    _registry = new AgentRegistry()
  }
  return _registry
}

/**
 * 获取代理加载器单�? */
export function getAgentLoader(options) {
  if (!_loader) {
    _loader = new AgentLoader(options)
  }
  return _loader
}

/**
 * 重置单例（用于测试）
 */
export function resetAgents() {
  _registry = null
  _loader = null
}

/**
 * 初始化默认代理（加载内置代理�? */
export function initDefaultAgents() {
  const registry = getAgentRegistryInstance()
  registry.registerAll(getBuiltinAgents())
  return registry
}
