// ============================================================
// Commands 模块 �?统一导出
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

// 单例
let _loader = null
let _template = null

/**
 * 获取命令加载器单�? */
export function getCommandLoader(options) {
  if (!_loader) {
    _loader = new CommandLoader(options)
  }
  return _loader
}

/**
 * 获取模板处理器单�? */
export function getCommandTemplate(options) {
  if (!_template) {
    _template = new CommandTemplate(options)
  }
  return _template
}

/**
 * 重置单例（用于测试）
 */
export function resetCommands() {
  _loader = null
  _template = null
}
