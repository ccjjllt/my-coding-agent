// ============================================================
// TUI Styled Components — 样式化组件
// 参考 MiMo-Code 的设计风格
// ============================================================

import { Component, Text } from './index.mjs'

/**
 * 样式常量
 */
export const Style = {
  // 文本样式
  TEXT_HIGHLIGHT: '\x1b[96m',
  TEXT_HIGHLIGHT_BOLD: '\x1b[96m\x1b[1m',
  TEXT_DIM: '\x1b[90m',
  TEXT_DIM_BOLD: '\x1b[90m\x1b[1m',
  TEXT_NORMAL: '\x1b[0m',
  TEXT_NORMAL_BOLD: '\x1b[1m',
  TEXT_WARNING: '\x1b[93m',
  TEXT_WARNING_BOLD: '\x1b[93m\x1b[1m',
  TEXT_DANGER: '\x1b[91m',
  TEXT_DANGER_BOLD: '\x1b[91m\x1b[1m',
  TEXT_SUCCESS: '\x1b[92m',
  TEXT_SUCCESS_BOLD: '\x1b[92m\x1b[1m',
  TEXT_INFO: '\x1b[94m',
  TEXT_INFO_BOLD: '\x1b[94m\x1b[1m',

  // 背景色
  BG_PRIMARY: '\x1b[48;5;236m',
  BG_SECONDARY: '\x1b[48;5;238m',
  BG_ACCENT: '\x1b[48;5;68m',

  // 重置
  RESET: '\x1b[0m',
}

/**
 * Logo 组件 — Chovy Code 标志
 */
export class Logo extends Component {
  constructor(options = {}) {
    super(options)
    this.animated = options.animated || false
    this.frame = 0
  }

  _render() {
    const wordmark = [
      '⠀                                       ',
      '█▀▄▀█ █ █▄ ▄█ █▀▀█ █▀▀ █▀▀█ █▀▀▄ █▀▀▀',
      '█ ▀ █ █ █ ▀ █ █  █ █   █  █ █  █ █▀▀ ',
      '▀   ▀ ▀ ▀   ▀ ▀▀▀▀ ▀▀▀ ▀▀▀▀ ▀▀▀  ▀▀▀▀',
    ]

    const lines = []
    lines.push('')
    for (const row of wordmark) {
      lines.push(`${Style.TEXT_HIGHLIGHT_BOLD}${row}${Style.RESET}`)
    }
    lines.push('')
    lines.push(`${Style.TEXT_DIM}  Chovy Code - AI Coding Assistant${Style.RESET}`)
    lines.push('')

    return lines.join('\n')
  }
}

/**
 * Spinner 组件 — 加载动画
 */
export class Spinner extends Component {
  constructor(options = {}) {
    super(options)
    this.frames = options.frames || ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
    this.frame = 0
    this.message = options.message || ''
    this._interval = null
  }

  start(message) {
    this.message = message || this.message
    this.visible = true
    this._interval = setInterval(() => {
      this.frame = (this.frame + 1) % this.frames.length
      this.markDirty()
    }, 80)
  }

  stop() {
    if (this._interval) {
      clearInterval(this._interval)
      this._interval = null
    }
    this.visible = false
  }

  _render() {
    if (!this.visible) return ''
    const frame = this.frames[this.frame]
    return `${Style.TEXT_HIGHLIGHT}${frame}${Style.RESET} ${this.message}`
  }
}

/**
 * Status Bar 组件 — 状态栏
 */
export class StatusBar extends Component {
  constructor(options = {}) {
    super(options)
    this.left = options.left || []
    this.right = options.right || []
    this.separator = options.separator || ' │ '
  }

  setLeft(items) {
    this.left = items
    this.markDirty()
  }

  setRight(items) {
    this.right = items
    this.markDirty()
  }

  _render() {
    const leftStr = this.left.join(this.separator)
    const rightStr = this.right.join(this.separator)
    const width = this.bounds.width || 80
    const padding = Math.max(0, width - leftStr.length - rightStr.length)

    return `${Style.BG_PRIMARY}${Style.TEXT_HIGHLIGHT_BOLD} ${leftStr}${' '.repeat(padding)}${rightStr} ${Style.RESET}`
  }
}

/**
 * Dialog 组件 — 对话框
 */
export class Dialog extends Component {
  constructor(options = {}) {
    super(options)
    this.title = options.title || ''
    this.message = options.message || ''
    this.options = options.options || []
    this.selectedIndex = 0
    this.result = null
  }

  handleKey(key) {
    if (key.name === 'up' || (key.name === 'k' && !key.ctrl)) {
      this.selectedIndex = Math.max(0, this.selectedIndex - 1)
      this.markDirty()
      return true
    }
    if (key.name === 'down' || (key.name === 'j' && !key.ctrl)) {
      this.selectedIndex = Math.min(this.options.length - 1, this.selectedIndex + 1)
      this.markDirty()
      return true
    }
    if (key.name === 'return') {
      this.result = this.options[this.selectedIndex]
      this.visible = false
      this.markDirty()
      return true
    }
    if (key.name === 'escape') {
      this.result = null
      this.visible = false
      this.markDirty()
      return true
    }
    return false
  }

  _render() {
    if (!this.visible) return ''

    const width = Math.min(60, this.bounds.width || 80)
    const parts = []

    // 标题
    parts.push(`${'─'.repeat(width)}`)
    if (this.title) {
      parts.push(`  ${Style.TEXT_HIGHLIGHT_BOLD}${this.title}${Style.RESET}`)
      parts.push('')
    }

    // 消息
    if (this.message) {
      parts.push(`  ${this.message}`)
      parts.push('')
    }

    // 选项
    for (let i = 0; i < this.options.length; i++) {
      const selected = i === this.selectedIndex
      const prefix = selected ? `${Style.TEXT_HIGHLIGHT_BOLD}▸ ` : '  '
      const suffix = selected ? Style.RESET : ''
      parts.push(`${prefix}${this.options[i]}${suffix}`)
    }

    parts.push('')
    parts.push(`${Style.TEXT_DIM}  ↑↓ Navigate  Enter Select  Esc Cancel${Style.RESET}`)
    parts.push(`${'─'.repeat(width)}`)

    return parts.join('\n')
  }
}

/**
 * Message 组件 — 消息气泡
 */
export class Message extends Component {
  constructor(options = {}) {
    super(options)
    this.role = options.role || 'assistant'
    this.content = options.content || ''
    this.timestamp = options.timestamp || new Date()
    this.model = options.model || null
    this.tokens = options.tokens || null
  }

  _render() {
    const parts = []
    const isUser = this.role === 'user'

    // 角色标签
    const roleStyle = isUser ? Style.TEXT_SUCCESS_BOLD : Style.TEXT_HIGHLIGHT_BOLD
    const roleName = isUser ? 'You' : 'Chovy'
    parts.push(`${roleStyle}${roleName}${Style.RESET}`)

    // 内容
    const lines = this.content.split('\n')
    for (const line of lines) {
      parts.push(`  ${line}`)
    }

    // 元信息
    if (this.model || this.tokens) {
      const meta = []
      if (this.model) meta.push(this.model)
      if (this.tokens) meta.push(`${this.tokens} tokens`)
      parts.push(`${Style.TEXT_DIM}  ${meta.join(' · ')}${Style.RESET}`)
    }

    return parts.join('\n')
  }
}

/**
 * Diff 组件 — 差异显示
 */
export class Diff extends Component {
  constructor(options = {}) {
    super(options)
    this.changes = options.changes || []
  }

  setChanges(changes) {
    this.changes = changes
    this.markDirty()
  }

  _render() {
    if (this.changes.length === 0) return `${Style.TEXT_DIM}  No changes${Style.RESET}`

    const parts = []
    for (const change of this.changes) {
      if (change.type === 'add') {
        parts.push(`${Style.TEXT_SUCCESS}+ ${change.line}${Style.RESET}`)
      } else if (change.type === 'remove') {
        parts.push(`${Style.TEXT_DANGER}- ${change.line}${Style.RESET}`)
      } else {
        parts.push(`  ${change.line}`)
      }
    }

    return parts.join('\n')
  }
}
