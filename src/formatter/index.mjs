// ============================================================
// Formatter 妯″潡 鈥?缁熶竴瀵煎嚭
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

// 鍗曚緥
let _registry = null
let _executor = null

/**
 * 鑾峰彇鏍煎紡鍖栧伐鍏锋敞鍐岃〃鍗曚緥
 */
export function getFormatterRegistryInstance() {
  if (!_registry) {
    _registry = new FormatterRegistry()
  }
  return _registry
}

/**
 * 鑾峰彇鏍煎紡鍖栨墽琛屽櫒鍗曚緥
 */
export function getFormatterExecutor(options) {
  if (!_executor) {
    _executor = new FormatterExecutor(options)
  }
  return _executor
}

/**
 * 閲嶇疆鍗曚緥锛堢敤浜庢祴璇曪級
 */
export function resetFormatters() {
  _registry = null
  _executor = null
}

/**
 * 鍒濆鍖栭粯璁ゆ牸寮忓寲宸ュ叿锛堝姞杞藉唴缃伐鍏凤級
 */
export function initDefaultFormatters(config) {
  const registry = getFormatterRegistryInstance()
  registry.registerAll(getBuiltinFormatters())
  registry.applyConfig(config)
  return registry
}
