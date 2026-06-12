// ============================================================
// TUI KeybindManager - 按键绑定管理
// ============================================================

import { EventEmitter } from 'events'

const DEFAULT_KEYBINDS = {
  leader: 'ctrl+x',
  app_exit: 'ctrl+c,ctrl+d,<leader>q',
  clear: 'ctrl+l',
  command_list: 'ctrl+p',
  session_compact: '<leader>c',
  session_new: '<leader>n',
  session_list: '<leader>l',
  session_export: '<leader>x',
  messages_undo: '<leader>u',
  messages_redo: '<leader>r',
  messages_copy: '<leader>y',
  model_list: '<leader>m',
  theme_list: '<leader>t',
  status_view: '<leader>s',
  editor_open: '<leader>e',
  help_show: '<leader>h',
  init_project: '<leader>i',
  tool_details: '<leader>d',
  input_submit: 'return',
  input_newline: 'shift+return,ctrl+return,alt+return,ctrl+j',
  input_clear: 'ctrl+c',
  input_move_left: 'left,ctrl+b',
  input_move_right: 'right,ctrl+f',
  input_move_up: 'up',
  input_move_down: 'down',
  input_line_home: 'home,ctrl+a',
  input_line_end: 'end,ctrl+e',
  input_delete_to_line_start: 'ctrl+u',
  input_delete_to_line_end: 'ctrl+k',
  input_delete_word_backward: 'ctrl+w,ctrl+backspace,alt+backspace',
  exit: 'ctrl+c',
}

/**
 * 按键绑定管理器
 */
export class KeybindManager extends EventEmitter {
  constructor(options = {}) {
    super()
    this.bindings = new Map()
    this.keybinds = { ...DEFAULT_KEYBINDS, ...(options.keybinds || {}) }
    this.leaderTimer = null
    this.leaderPending = false
    this.leaderTimeoutMs = options.leaderTimeoutMs || 2000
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
    const parsed = this._keyToInfo(key, false)
    return this._parseBinding(binding).some(item => this._matchInfo(item, parsed))
  }

  handleKey(key) {
    const isLeaderKey = this.match('leader', key)

    if (isLeaderKey && !this.leaderPending) {
      this._setLeaderPending(true)
      return null
    }

    const parsed = this._keyToInfo(key, this.leaderPending)
    if (this.leaderPending) this._setLeaderPending(false)

    for (const [action, binding] of Object.entries(this.keybinds)) {
      if (action === 'leader' || binding === 'none') continue
      if (this._parseBinding(binding).some(item => this._matchInfo(item, parsed))) {
        return action
      }
    }

    const keyStr = this._keyToString(key)
    const handler = this.bindings.get(keyStr)
    if (handler) {
      return handler(key)
    }
    return null
  }

  _keyToString(key) {
    const raw = this._normalizeKeyName(key.key || key.name || key.char)
    const parts = []
    if (key.ctrl) parts.push('ctrl')
    if (key.shift) parts.push('shift')
    if (key.alt) parts.push('alt')
    if (key.meta) parts.push('meta')
    if (key.super) parts.push('super')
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

  _setLeaderPending(value) {
    this.leaderPending = value
    clearTimeout(this.leaderTimer)
    this.leaderTimer = null
    if (value) {
      this.leaderTimer = setTimeout(() => {
        this.leaderPending = false
        this.emit('leaderTimeout')
      }, this.leaderTimeoutMs)
    }
  }

  _parseBinding(binding) {
    if (!binding || binding === 'none') return []
    return String(binding).split(',')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => this._parseCombo(part))
  }

  _parseCombo(combo) {
    const info = { name: '', ctrl: false, shift: false, alt: false, meta: false, super: false, leader: false }
    const normalized = combo.toLowerCase().replaceAll('<leader>', 'leader+')
    for (const part of normalized.split('+').map(p => p.trim()).filter(Boolean)) {
      if (part === 'ctrl' || part === 'control') info.ctrl = true
      else if (part === 'shift') info.shift = true
      else if (part === 'alt' || part === 'option') info.alt = true
      else if (part === 'meta') { info.meta = true; info.alt = true }
      else if (part === 'super' || part === 'cmd' || part === 'command') info.super = true
      else if (part === 'leader') info.leader = true
      else info.name = this._normalizeKeyName(part)
    }
    return info
  }

  _keyToInfo(key, leader = false) {
    return {
      name: this._normalizeKeyName(key.key || key.name || key.char),
      ctrl: !!key.ctrl,
      shift: !!key.shift,
      alt: !!key.alt || !!key.meta,
      meta: !!key.meta,
      super: !!key.super,
      leader: !!leader,
    }
  }

  _matchInfo(binding, key) {
    const altMatches = binding.alt === key.alt || (binding.alt && key.meta)
    const metaMatches = binding.meta === key.meta || (!binding.meta && binding.alt && key.meta)
    return binding.name === key.name &&
      binding.ctrl === key.ctrl &&
      binding.shift === key.shift &&
      altMatches &&
      metaMatches &&
      binding.super === key.super &&
      binding.leader === key.leader
  }

  _normalizeKeyName(name) {
    const raw = String(name || '').toLowerCase()
    if (raw === 'char') return ''
    if (raw === 'esc') return 'escape'
    if (raw === 'enter') return 'return'
    if (raw === 'del') return 'delete'
    if (raw === ' ') return 'space'
    return raw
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
