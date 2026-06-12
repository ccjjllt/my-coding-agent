// ============================================================
// LSP 模块 �?统一导出
// ============================================================

export {
  LSPRegistry,
  getLSPRegistry,
  resetLSPRegistry,
} from './LSPRegistry.mjs'

export {
  LSPClientStatus,
  LSPClient,
} from './LSPClient.mjs'

export {
  typescript,
  eslint,
  biome,
  pyright,
  gopls,
  rustAnalyzer,
  clangd,
  bashLS,
  vueLS,
  dartLS,
  zls,
  terraformLS,
  getBuiltinLSPServers,
} from './builtin-servers.mjs'

import { LSPRegistry } from './LSPRegistry.mjs'
import { LSPClient } from './LSPClient.mjs'
import { getBuiltinLSPServers } from './builtin-servers.mjs'

// 单例
let _registry = null

/**
 * 获取 LSP 注册表单�? */
export function getLSPRegistryInstance() {
  if (!_registry) {
    _registry = new LSPRegistry()
  }
  return _registry
}

/**
 * 重置 LSP 注册表（用于测试�? */
export function resetLSP() {
  _registry = null
}

/**
 * 初始化默�?LSP 服务器（加载内置服务器）
 */
export function initDefaultLSPServers(config) {
  const registry = getLSPRegistryInstance()
  registry.registerAll(getBuiltinLSPServers())
  registry.applyConfig(config)
  return registry
}
