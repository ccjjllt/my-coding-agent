// ============================================================
// Rules 妯″潡 鈥?缁熶竴瀵煎嚭
// ============================================================

export { RulesLoader } from './RulesLoader.mjs'
export { CustomInstructions } from './CustomInstructions.mjs'
export { RulesManager } from './RulesManager.mjs'

import { RulesManager } from './RulesManager.mjs'

// 鍗曚緥
let _manager = null

/**
 * 鑾峰彇瑙勫垯绠＄悊鍣ㄥ崟渚? */
export function getRulesManager(options) {
  if (!_manager) {
    _manager = new RulesManager(options)
  }
  return _manager
}

/**
 * 閲嶇疆瑙勫垯绠＄悊鍣紙鐢ㄤ簬娴嬭瘯锛? */
export function resetRules() {
  _manager = null
}
