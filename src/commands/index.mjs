// ============================================================
// Commands 妯″潡 鈥?缁熶竴瀵煎嚭
// ============================================================

export {
  fromJSON,
  fromMarkdown,
  parseFrontmatter,
  extractHints,
  validateCommand,
} from './CommandDefinition.mjs'

export { CommandLoader } from './CommandLoader.mjs'
export { CommandTemplate, processTemplate } from './CommandTemplate.mjs'

import { CommandLoader } from './CommandLoader.mjs'
import { CommandTemplate } from './CommandTemplate.mjs'

// 鍗曚緥
let _loader = null
let _template = null

/**
 * 鑾峰彇鍛戒护鍔犺浇鍣ㄥ崟渚? */
export function getCommandLoader(options) {
  if (!_loader) {
    _loader = new CommandLoader(options)
  }
  return _loader
}

/**
 * 鑾峰彇妯℃澘澶勭悊鍣ㄥ崟渚? */
export function getCommandTemplate(options) {
  if (!_template) {
    _template = new CommandTemplate(options)
  }
  return _template
}

/**
 * 閲嶇疆鍗曚緥锛堢敤浜庢祴璇曪級
 */
export function resetCommands() {
  _loader = null
  _template = null
}
