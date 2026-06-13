// ============================================================
// MCP 妯″潡 鈥?缁熶竴瀵煎嚭
// ============================================================

export {
  MCPServerType,
  fromConfig,
  fromLocalConfig,
  fromRemoteConfig,
  detectType,
  fromClaudeConfig,
  validateConfig,
} from './MCPConfig.mjs'

export {
  MCPClientStatus,
  MCPClient,
} from './MCPClient.mjs'

export {
  MCPManager,
  getMCPManager,
  resetMCPManager,
} from './MCPManager.mjs'

import { MCPManager } from './MCPManager.mjs'

// 鍗曚緥
let _manager = null

/**
 * 鑾峰彇 MCP 绠＄悊鍣ㄥ崟渚? */
export function getMCPManagerInstance() {
  if (!_manager) {
    _manager = new MCPManager()
  }
  return _manager
}

/**
 * 閲嶇疆 MCP 绠＄悊鍣紙鐢ㄤ簬娴嬭瘯锛? */
export function resetMCP() {
  _manager = null
}
