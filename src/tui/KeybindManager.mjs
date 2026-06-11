// ============================================================
// TUI KeybindManager — 按键绑定管理
// ============================================================

/**
 * 按键绑定管理器
 */
export class KeybindManager {
  constructor() {
    this.bindings = new Map()
    this.leaderKey = null
    this.leaderTimeout = null
    this.leaderPending = false
    this._initDefaults()
  }

  _initDefaults() {
    this.bind('ctrl+c', () => ({ action: 'exit' }))
    this.bind('ctrl+l', () => ({ action: 'clear' }))
    this.bind('ctrl+k', () => ({ action: 'clearInput' }))
    this.bind('ctrl+u', () => ({ action: 'deleteToLineStart' }))
    this.bind('ctrl+a', () => ({ action: 'moveToLineStart' }))
    this.bind('ctrl+e', () => ({ action: 'moveToLineEnd' }))
    this.bind('tab', () => ({ action: 'autocomplete' }))
  }

  /**
   * 绑定按键
   */
  bind(key, handler) {
    this.bindings.set(key, handler)
  }

  /**
   * 解绑按键
   */
  unbind(key) {
    this.bindings.delete(key)
  }

  /**
   * 处理按键
   */
  handleKey(key) {
    const keyStr = this._keyToString(key)
    const handler = this.bindings.get(keyStr)
    if (handler) {
      return handler(key)
    }
    return null
  }

  /**
   * 将按键对象转换为字符串
   */
  _keyToString(key) {
    const parts = []
    if (key.ctrl) parts.push('ctrl')
    if (key.meta) parts.push('meta')
    if (key.shift) parts.push('shift')
    parts.push(key.name)
    return parts.join('+')
  }

  /**
   * 设置 leader 键
   */
  setLeader(key, timeout = 1000) {
    this.leaderKey = key
    this.leaderTimeout = timeout
  }

  /**
   * 获取所有绑定
   */
  getBindings() {
    return Array.from(this.bindings.entries()).map(([key, handler]) => ({
      key,
      handler,
    }))
  }
}
