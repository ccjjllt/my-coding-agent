// ============================================================
// 权限结果类型 — PermissionResult + PermissionDecisionReason
// ============================================================

/**
 * @typedef {'allow'|'deny'|'ask'|'passthrough'} PermissionBehavior
 */

/**
 * @typedef {Object} PermissionDecisionReason
 * @property {string} type - 'rule'|'hook'|'classifier'|'safetyCheck'|'mode'|'other'
 * @property {*} [rule] - 关联的规则
 * @property {string} [reason] - 原因说明
 * @property {string} [hookName] - 钩子名
 * @property {string} [classifier] - 分类器名
 * @property {string} [mode] - 权限模式
 */

/**
 * @typedef {Object} PermissionResult
 * @property {PermissionBehavior} behavior - 行为
 * @property {string} [message] - 消息
 * @property {PermissionDecisionReason} [decisionReason] - 决策原因
 * @property {Object} [updatedInput] - 更新后的输入
 * @property {Array} [suggestions] - 建议的权限更新
 */

/**
 * 创建允许结果
 * @param {Object} [options]
 * @returns {PermissionResult}
 */
export function allow(options = {}) {
  return {
    behavior: 'allow',
    updatedInput: options.updatedInput,
    decisionReason: options.decisionReason,
  }
}

/**
 * 创建拒绝结果
 * @param {string} message
 * @param {Object} [options]
 * @returns {PermissionResult}
 */
export function deny(message, options = {}) {
  return {
    behavior: 'deny',
    message,
    decisionReason: options.decisionReason,
  }
}

/**
 * 创建询问结果
 * @param {string} message
 * @param {Object} [options]
 * @returns {PermissionResult}
 */
export function ask(message, options = {}) {
  return {
    behavior: 'ask',
    message,
    decisionReason: options.decisionReason,
    suggestions: options.suggestions,
  }
}

/**
 * 创建透传结果（继续到下一层检查）
 * @param {string} message
 * @param {Object} [options]
 * @returns {PermissionResult}
 */
export function passthrough(message, options = {}) {
  return {
    behavior: 'passthrough',
    message,
    decisionReason: options.decisionReason,
    suggestions: options.suggestions,
  }
}

/**
 * 判断结果是否为允许
 * @param {PermissionResult} result
 * @returns {boolean}
 */
export function isAllowed(result) {
  return result.behavior === 'allow'
}

/**
 * 判断结果是否为拒绝
 * @param {PermissionResult} result
 * @returns {boolean}
 */
export function isDenied(result) {
  return result.behavior === 'deny'
}

/**
 * 判断结果是否需要询问用户
 * @param {PermissionResult} result
 * @returns {boolean}
 */
export function isAsk(result) {
  return result.behavior === 'ask'
}
