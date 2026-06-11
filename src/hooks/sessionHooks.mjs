// ============================================================
// 会话钩子 — 运行时注册/注销钩子
// ============================================================

/**
 * 会话钩子存储
 */
const sessionHooks = new Map()       // event → HookMatcher[]
const functionHooks = new Map()      // id → FunctionHook

/**
 * 添加会话钩子
 *
 * @param {string} event - 事件名
 * @param {object} hook - 钩子配置
 * @param {string} [matcher] - 匹配模式
 */
export function addSessionHook(event, hook, matcher = '*') {
  if (!sessionHooks.has(event)) {
    sessionHooks.set(event, [])
  }

  const matchers = sessionHooks.get(event)
  let existing = matchers.find(m => m.matcher === matcher)

  if (!existing) {
    existing = { matcher, hooks: [] }
    matchers.push(existing)
  }

  existing.hooks.push(hook)
}

/**
 * 添加函数钩子（内部回调）
 *
 * @param {string} id - 钩子 ID
 * @param {string} event - 事件名
 * @param {Function} callback - 回调函数
 * @param {object} [options] - 选项
 */
export function addFunctionHook(id, event, callback, options = {}) {
  functionHooks.set(id, {
    type: 'callback',
    event,
    callback,
    timeout: options.timeout || 60_000,
    internal: true,
  })

  // 同时添加到会话钩子
  addSessionHook(event, { type: 'callback', callback, timeout: options.timeout }, options.matcher)
}

/**
 * 移除会话钩子
 *
 * @param {string} event - 事件名
 * @param {string} [matcher] - 匹配模式
 */
export function removeSessionHook(event, matcher) {
  if (!matcher) {
    sessionHooks.delete(event)
    return
  }

  const matchers = sessionHooks.get(event)
  if (matchers) {
    const idx = matchers.findIndex(m => m.matcher === matcher)
    if (idx !== -1) matchers.splice(idx, 1)
  }
}

/**
 * 移除函数钩子
 *
 * @param {string} id - 钩子 ID
 */
export function removeFunctionHook(id) {
  const hook = functionHooks.get(id)
  if (hook) {
    removeSessionHook(hook.event)
    functionHooks.delete(id)
  }
}

/**
 * 获取指定事件的会话钩子
 *
 * @param {string} event - 事件名
 * @returns {Array} 钩子匹配器数组
 */
export function getSessionHooks(event) {
  return sessionHooks.get(event) || []
}

/**
 * 获取所有函数钩子
 *
 * @returns {Map}
 */
export function getFunctionHooks() {
  return functionHooks
}

/**
 * 清除所有会话钩子
 */
export function clearSessionHooks() {
  sessionHooks.clear()
  functionHooks.clear()
}

/**
 * 获取会话钩子状态
 *
 * @returns {object}
 */
export function getSessionHooksStatus() {
  const events = {}
  for (const [event, matchers] of sessionHooks) {
    events[event] = matchers.reduce((sum, m) => sum + m.hooks.length, 0)
  }
  return {
    events,
    functionHooks: functionHooks.size,
  }
}
