// ============================================================
// Rules 模块 �?统一导出
// ============================================================

export { RulesLoader } from './RulesLoader.mjs'
export { CustomInstructions } from './CustomInstructions.mjs'
export { RulesManager } from './RulesManager.mjs'

import { RulesManager } from './RulesManager.mjs'

// 单例
let _manager = null

/**
 * 获取规则管理器单�? */
export function getRulesManager(options) {
  if (!_manager) {
    _manager = new RulesManager(options)
  }
  return _manager
}

/**
 * 重置规则管理器（用于测试�? */
export function resetRules() {
  _manager = null
}
