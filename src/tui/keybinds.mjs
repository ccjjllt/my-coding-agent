// ============================================================
// Keybinds 模块 ?统一导出
// ============================================================

export { KeybindManager } from './KeybindManager.mjs'

import { KeybindManager } from './KeybindManager.mjs'

// 单例
let _instance = null

/**
 * 获取快捷键管理器单例
 */
export function getKeybindManager(options) {
  if (!_instance) {
    _instance = new KeybindManager(options)
  }
  return _instance
}

/**
 * 重置快捷键管理器（用于测试）
 */
export function resetKeybinds() {
  _instance = null
}
