// ============================================================
// TUI KeybindManager - 按键绑定管理
// ============================================================

import { EventEmitter } from 'events'

const DEFAULT_KEYBINDS = {
  leader: 'ctrl+x',
  input_submit: 'return',
  input_newline: 'shift+return',
  clear: 'ctrl+l',
  exit: 'ctrl+c',
}

/**
 * 按键绑定管理器
 */
export class KeybindManager extends EventEmitter {
  constructor() {
    super()
    this.bindings = new Map()
    this.keybinds = { ...DEFAULT_KEYBINDS }
    this.leaderTimer = null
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

  bind(key, handler) {
    this.bindings.set(key, handler)
  }

  unbind(key) {
    this.bindings.delete(key)
  }

  getKeybinds() {
    return { ...this.keybinds }
  }

  setKeybind(action, keybind) {
    this.keybinds[action] = keybind
  }

  disableKeybind(action) {
    this.keybinds[action] = 'none'
  }

  isDisabled(action) {
    return this.keybinds[action] === 'none'
  }

  match(action, key) {
    const binding = this.keybinds[action]
    if (!binding || binding === 'none') return false
    const keyStr = this._keyToString(key)
    return binding.split(',').map(s => this._normalizeBinding(s.trim())).includes(keyStr)
  }

  handleKey(key) {
    const keyStr = this._keyToString(key)

    if (keyStr === this.keybinds.leader) {
      this.leaderPending = true
      clearTimeout(this.leaderTimer)
      this.leaderTimer = setTimeout(() => {
        this.leaderPending = false
        this.emit('leaderTimeout')
      }, 2000)
    }

    for (const [action, binding] of Object.entries(this.keybinds)) {
      if (action === 'leader' || binding === 'none') continue
      if (binding.split(',').map(s => this._normalizeBinding(s.trim())).includes(keyStr)) {
        return action
      }
    }

    const handler = this.bindings.get(keyStr)
    if (handler) {
      return handler(key)
    }
    return null
  }

  _keyToString(key) {
    const raw = key.key || key.name
    const parts = []
    if (key.ctrl) parts.push('ctrl')
    if (key.shift) parts.push('shift')
    if (key.alt) parts.push('alt')
    if (key.meta) parts.push('meta')
    parts.push(raw)
    return parts.join('+')
  }

  _normalizeBinding(binding) {
    if (!binding) return binding
    const parts = binding.split('+')
    const key = parts[parts.length - 1]
    const mods = new Set(parts.slice(0, -1))
    const normalized = []
    if (mods.has('ctrl')) normalized.push('ctrl')
    if (mods.has('shift')) normalized.push('shift')
    if (mods.has('alt')) normalized.push('alt')
    if (mods.has('meta')) normalized.push('meta')
    normalized.push(key)
    return normalized.join('+')
  }

  getBindings() {
    return Array.from(this.bindings.entries()).map(([key, handler]) => ({
      key,
      handler,
    }))
  }

  getHelp() {
    const rows = Object.entries(this.keybinds)
      .map(([action, key]) => `  ${key.padEnd(16)} ${action}`)
      .join('\n')
    return `Keyboard Shortcuts\n${rows}`
  }
}
