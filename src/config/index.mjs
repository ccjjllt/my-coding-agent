// ============================================================
// Config 妯″潡 鈥?缁熶竴瀵煎嚭
// ============================================================

export {
  ConfigSchema,
  DEFAULT_CONFIG,
  CONFIG_FIELDS,
  PROVIDER_SCHEMA,
  AGENT_SCHEMA,
  COMPACTION_SCHEMA,
  CHECKPOINT_SCHEMA,
  SERVER_SCHEMA,
  validateConfig,
  getDefaultConfig,
} from './ConfigSchema.mjs'

export { ConfigLoader } from './ConfigLoader.mjs'
export { ConfigMerger } from './ConfigMerger.mjs'
export { VariableSubstitution } from './VariableSubstitution.mjs'

import { ConfigLoader } from './ConfigLoader.mjs'
import { ConfigMerger } from './ConfigMerger.mjs'
import { VariableSubstitution } from './VariableSubstitution.mjs'

// 鍗曚緥
let _loader = null
let _merger = null

/**
 * 鑾峰彇閰嶇疆鍔犺浇鍣ㄥ崟渚? */
export function getConfigLoader(options) {
  if (!_loader) {
    _loader = new ConfigLoader(options)
  }
  return _loader
}

/**
 * 鑾峰彇閰嶇疆鍚堝苟鍣ㄥ崟渚? */
export function getConfigMerger() {
  if (!_merger) {
    _merger = new ConfigMerger()
  }
  return _merger
}

/**
 * 閲嶇疆鍗曚緥锛堢敤浜庢祴璇曪級
 */
export function resetConfig() {
  _loader = null
  _merger = null
}

/**
 * 鍔犺浇閰嶇疆锛堝揩鎹峰嚱鏁帮級
 */
export async function loadConfig(options) {
  const loader = getConfigLoader(options)
  return loader.load()
}
