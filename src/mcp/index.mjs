// ============================================================
// MCP 模块 �?统一导出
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

// 单例
let _manager = null

/**
 * 获取 MCP 管理器单�? */
export function getMCPManagerInstance() {
  if (!_manager) {
    _manager = new MCPManager()
  }
  return _manager
}

/**
 * 重置 MCP 管理器（用于测试�? */
export function resetMCP() {
  _manager = null
}
