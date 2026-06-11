// ============================================================
// Config 模块 �?统一导出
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

// 单例
let _loader = null
let _merger = null

/**
 * 获取配置加载器单�? */
export function getConfigLoader(options) {
  if (!_loader) {
    _loader = new ConfigLoader(options)
  }
  return _loader
}

/**
 * 获取配置合并器单�? */
export function getConfigMerger() {
  if (!_merger) {
    _merger = new ConfigMerger()
  }
  return _merger
}

/**
 * 重置单例（用于测试）
 */
export function resetConfig() {
  _loader = null
  _merger = null
}

/**
 * 加载配置（快捷函数）
 */
export async function loadConfig(options) {
  const loader = getConfigLoader(options)
  return loader.load()
}
