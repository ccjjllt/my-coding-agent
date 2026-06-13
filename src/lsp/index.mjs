// ============================================================
// LSP 妯″潡 鈥?缁熶竴瀵煎嚭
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

// 鍗曚緥
let _registry = null

/**
 * 鑾峰彇 LSP 娉ㄥ唽琛ㄥ崟渚? */
export function getLSPRegistryInstance() {
  if (!_registry) {
    _registry = new LSPRegistry()
  }
  return _registry
}

/**
 * 閲嶇疆 LSP 娉ㄥ唽琛紙鐢ㄤ簬娴嬭瘯锛? */
export function resetLSP() {
  _registry = null
}

/**
 * 鍒濆鍖栭粯璁?LSP 鏈嶅姟鍣紙鍔犺浇鍐呯疆鏈嶅姟鍣級
 */
export function initDefaultLSPServers(config) {
  const registry = getLSPRegistryInstance()
  registry.registerAll(getBuiltinLSPServers())
  registry.applyConfig(config)
  return registry
}
