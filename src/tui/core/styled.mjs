// ============================================================
// TUI styled components
// ============================================================

import { Component } from './index.mjs'

export const Style = {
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
  BG_PRIMARY: '\x1b[48;5;236m',
  BG_SECONDARY: '\x1b[48;5;238m',
  BG_ACCENT: '\x1b[48;5;68m',
  RESET: '\x1b[0m',
}

export function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '')
}

export function visibleLength(text) {
  return stripAnsi(text).length
}

export function truncateVisible(text, maxWidth) {
  const raw = String(text || '')
  if (maxWidth <= 0) return ''
  if (visibleLength(raw) <= maxWidth) return raw
  const plain = stripAnsi(raw)
  if (maxWidth <= 3) return '.'.repeat(maxWidth)
  return plain.slice(0, Math.max(0, maxWidth - 3)) + '...'
}

export function padVisible(text, width) {
  const value = String(text || '')
  return value + ' '.repeat(Math.max(0, width - visibleLength(value)))
}

export function wrapText(text, width, { indent = '' } = {}) {
  const max = Math.max(8, width)
  const out = []
  for (const sourceLine of String(text || '').split('\n')) {
    let line = sourceLine
    if (!line) {
      out.push('')
      continue
    }
    while (visibleLength(line) > max) {
      let cut = max
      const slice = line.slice(0, max + 1)
      const space = slice.lastIndexOf(' ')
      if (space > 12) cut = space
      out.push(line.slice(0, cut))
      line = indent + line.slice(cut).trimStart()
    }
    out.push(line)
  }
  return out
}

export class Logo extends Component {
  _render() {
    const rows = [
      '   ________                   __              ______          __',
      '  / ____/ /_  ____ _   ____  / /   __  __    / ____/___  ____/ /__',
      ' / /   / __ \/ __ \ | / / / / /   / / / /   / /   / __ \/ __  / _ \\',
      '/ /___/ / / / /_/ / |/ / /_/ /   / /_/ /   / /___/ /_/ / /_/ /  __/',
      '\____/_/ /_/\____/|___/\____/    \__, /    \____/\____/\__,_/\___/',
      '                                /____/',
    ]
    return [
      '',
      ...rows.map(row => `${Style.TEXT_HIGHLIGHT_BOLD}${row}${Style.RESET}`),
      `${Style.TEXT_DIM}  AI coding agent for build, plan, compose, memory, tasks, tools, and sub-agents.${Style.RESET}`,
      '',
    ].join('\n')
  }
}

export class Spinner extends Component {
  constructor(options = {}) {
    super(options)
    this.frames = options.frames || ['-', '\\', '|', '/']
    this.frame = 0
    this.message = options.message || ''
    this._interval = null
    this.onFrame = options.onFrame || null
    this.visible = false
  }

  start(message) {
    this.message = message || this.message
    this.visible = true
    if (this._interval) clearInterval(this._interval)
    this._interval = setInterval(() => {
      this.frame = (this.frame + 1) % this.frames.length
      this.markDirty()
      this.onFrame?.()
    }, 120)
  }

  stop() {
    if (this._interval) clearInterval(this._interval)
    this._interval = null
    this.visible = false
  }

  _render() {
    if (!this.visible) return ''
    return `${Style.TEXT_HIGHLIGHT}${this.frames[this.frame]}${Style.RESET} ${this.message}`
  }
}

export class StatusBar extends Component {
  constructor(options = {}) {
    super(options)
    this.left = options.left || []
    this.right = options.right || []
    this.separator = options.separator || ' | '
  }

  setLeft(items) {
    this.left = Array.isArray(items) ? items : [items]
    this.markDirty()
  }

  setRight(items) {
    this.right = Array.isArray(items) ? items : [items]
    this.markDirty()
  }

  _render() {
    const width = this.bounds.width || process.stdout.columns || 80
    const left = truncateVisible(this.left.filter(Boolean).join(this.separator), Math.max(10, Math.floor(width * 0.62)))
    const right = truncateVisible(this.right.filter(Boolean).join(this.separator), Math.max(0, width - visibleLength(left) - 3))
    const gap = Math.max(1, width - visibleLength(left) - visibleLength(right) - 2)
    return `${Style.BG_PRIMARY}${Style.TEXT_HIGHLIGHT_BOLD} ${left}${' '.repeat(gap)}${right} ${Style.RESET}`
  }
}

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
      return true
    }
    if (key.name === 'down' || (key.name === 'j' && !key.ctrl)) {
      this.selectedIndex = Math.min(this.options.length - 1, this.selectedIndex + 1)
      return true
    }
    if (key.name === 'return') {
      this.result = this.options[this.selectedIndex]
      this.visible = false
      return true
    }
    if (key.name === 'escape') {
      this.result = null
      this.visible = false
      return true
    }
    return false
  }

  _render() {
    if (!this.visible) return ''
    const width = Math.min(70, this.bounds.width || process.stdout.columns || 80)
    const line = '-'.repeat(width)
    const parts = [line]
    if (this.title) parts.push(`${Style.TEXT_HIGHLIGHT_BOLD}${this.title}${Style.RESET}`)
    if (this.message) parts.push(...wrapText(this.message, width - 2))
    for (let i = 0; i < this.options.length; i++) {
      const selected = i === this.selectedIndex
      parts.push(`${selected ? Style.TEXT_HIGHLIGHT_BOLD + '>' : ' '} ${this.options[i]}${selected ? Style.RESET : ''}`)
    }
    parts.push(`${Style.TEXT_DIM}Up/Down navigate, Enter select, Esc cancel${Style.RESET}`)
    parts.push(line)
    return parts.join('\n')
  }
}

export class Message extends Component {
  constructor(options = {}) {
    super(options)
    this.role = options.role || 'assistant'
    this.content = options.content || ''
    this.timestamp = options.timestamp || new Date()
    this.model = options.model || null
    this.tokens = options.tokens || null
    this.kind = options.kind || null
  }

  _render() {
    const isUser = this.role === 'user'
    const isSystem = this.role === 'system'
    const roleStyle = isUser ? Style.TEXT_SUCCESS_BOLD : isSystem ? Style.TEXT_DIM_BOLD : Style.TEXT_HIGHLIGHT_BOLD
    const roleName = isUser ? 'You' : isSystem ? 'System' : 'Chovy'
    const prefix = this.kind ? ` ${Style.TEXT_DIM}[${this.kind}]${Style.RESET}` : ''
    const width = Math.max(40, (this.bounds.width || process.stdout.columns || 80) - 4)
    const lines = [`${roleStyle}${roleName}${Style.RESET}${prefix}`]
    for (const line of wrapText(this.content, width, { indent: '  ' })) {
      lines.push(`  ${line}`)
    }
    const meta = []
    if (this.model) meta.push(this.model)
    if (this.tokens) meta.push(`${this.tokens} tokens`)
    if (meta.length) lines.push(`${Style.TEXT_DIM}  ${meta.join(' | ')}${Style.RESET}`)
    return lines.join('\n')
  }
}

export class Diff extends Component {
  constructor(options = {}) {
    super(options)
    this.changes = options.changes || []
  }

  setChanges(changes) {
    this.changes = changes || []
    this.markDirty()
  }

  _render() {
    if (!this.changes.length) return `${Style.TEXT_DIM}No changes${Style.RESET}`
    return this.changes.map(change => {
      if (change.type === 'add') return `${Style.TEXT_SUCCESS}+ ${change.line}${Style.RESET}`
      if (change.type === 'remove') return `${Style.TEXT_DANGER}- ${change.line}${Style.RESET}`
      return `  ${change.line}`
    }).join('\n')
  }
}
