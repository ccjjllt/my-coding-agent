// ============================================================
// Formatter 模块 �?统一导出
// ============================================================

export {
  FormatterRegistry,
  getFormatterRegistry,
  resetFormatterRegistry,
} from './FormatterRegistry.mjs'

export {
  prettier,
  biome,
  eslint,
  ruff,
  black,
  gofmt,
  rustfmt,
  cargofmt,
  clangFormat,
  ktlint,
  dartFormat,
  zigFmt,
  shfmt,
  getBuiltinFormatters,
} from './builtin-formatters.mjs'

export { FormatterExecutor } from './FormatterExecutor.mjs'

import { FormatterRegistry } from './FormatterRegistry.mjs'
import { FormatterExecutor } from './FormatterExecutor.mjs'
import { getBuiltinFormatters } from './builtin-formatters.mjs'

// 单例
let _registry = null
let _executor = null

/**
 * 获取格式化工具注册表单例
 */
export function getFormatterRegistryInstance() {
  if (!_registry) {
    _registry = new FormatterRegistry()
  }
  return _registry
}

/**
 * 获取格式化执行器单例
 */
export function getFormatterExecutor(options) {
  if (!_executor) {
    _executor = new FormatterExecutor(options)
  }
  return _executor
}

/**
 * 重置单例（用于测试）
 */
export function resetFormatters() {
  _registry = null
  _executor = null
}

/**
 * 初始化默认格式化工具（加载内置工具）
 */
export function initDefaultFormatters(config) {
  const registry = getFormatterRegistryInstance()
  registry.registerAll(getBuiltinFormatters())
  registry.applyConfig(config)
  return registry
}
