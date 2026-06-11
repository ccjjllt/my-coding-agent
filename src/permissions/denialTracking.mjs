// ============================================================
// 拒绝熔断器 — 防止无限拒绝循环（46 行，教科书级设计）
// ============================================================

/**
 * @typedef {Object} DenialTrackingState
 * @property {number} consecutiveDenials - 连续拒绝次数
 * @property {number} totalDenials - 总拒绝次数
 */

/**
 * 熔断阈值
 */
export const DENIAL_LIMITS = {
  maxConsecutive: 3,    // 连续 3 次被拒 → 降级为人工确认
  maxTotal: 20,         // 累计 20 次被拒 → 整个 auto 模式熔断
}

/**
 * 创建初始状态
 * @returns {DenialTrackingState}
 */
export function createDenialTrackingState() {
  return {
    consecutiveDenials: 0,
    totalDenials: 0,
  }
}

/**
 * 记录一次拒绝
 * @param {DenialTrackingState} state
 * @returns {DenialTrackingState}
 */
export function recordDenial(state) {
  return {
    ...state,
    consecutiveDenials: state.consecutiveDenials + 1,
    totalDenials: state.totalDenials + 1,
  }
}

/**
 * 记录一次成功（重置连续计数，保留总计数）
 * @param {DenialTrackingState} state
 * @returns {DenialTrackingState}
 */
export function recordSuccess(state) {
  if (state.consecutiveDenials === 0) return state
  return {
    ...state,
    consecutiveDenials: 0,
  }
}

/**
 * 判断是否应该回退到用户确认
 * @param {DenialTrackingState} state
 * @returns {boolean}
 */
export function shouldFallbackToPrompting(state) {
  return (
    state.consecutiveDenials >= DENIAL_LIMITS.maxConsecutive ||
    state.totalDenials >= DENIAL_LIMITS.maxTotal
  )
}
