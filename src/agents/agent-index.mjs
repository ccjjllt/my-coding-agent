// ============================================================
// Agents 妯″潡 鈥?缁熶竴瀵煎嚭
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

// 鍗曚緥
let _registry = null
let _loader = null

/**
 * 鑾峰彇浠ｇ悊娉ㄥ唽琛ㄥ崟渚? */
export function getAgentRegistryInstance() {
  if (!_registry) {
    _registry = new AgentRegistry()
  }
  return _registry
}

/**
 * 鑾峰彇浠ｇ悊鍔犺浇鍣ㄥ崟渚? */
export function getAgentLoader(options) {
  if (!_loader) {
    _loader = new AgentLoader(options)
  }
  return _loader
}

/**
 * 閲嶇疆鍗曚緥锛堢敤浜庢祴璇曪級
 */
export function resetAgents() {
  _registry = null
  _loader = null
}

/**
 * 鍒濆鍖栭粯璁や唬鐞嗭紙鍔犺浇鍐呯疆浠ｇ悊锛? */
export function initDefaultAgents() {
  const registry = getAgentRegistryInstance()
  registry.registerAll(getBuiltinAgents())
  return registry
}
