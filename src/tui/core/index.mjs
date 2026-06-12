// ============================================================
// TUI Core — 现代化 TUI 框架核心
//
// 组件化架构：
// - Component: 基类，所有组件继承
// - Renderer: 渲染引擎，管理虚拟屏幕
// - EventManager: 事件分发
// ============================================================

import { EventEmitter } from 'events'

/**
 * 基础组件类
 */
export class Component {
  constructor(options = {}) {
    this.id = options.id || `comp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    this.parent = null
    this.children = []
    this.visible = options.visible !== false
    this.focused = false
    this.bounds = { x: 0, y: 0, width: 0, height: 0 }
    this.style = options.style || {}
    this._dirty = true
  }

  /**
   * 添加子组件
   */
  addChild(child) {
    child.parent = this
    this.children.push(child)
    return this
  }

  /**
   * 移除子组件
   */
  removeChild(child) {
    child.parent = null
    this.children = this.children.filter(c => c.id !== child.id)
    return this
  }

  /**
   * 渲染组件
   */
  render() {
    if (!this.visible) return ''
    return this._render()
  }

  /**
   * 子类实现渲染逻辑
   */
  _render() {
    return ''
  }

  /**
   * 处理按键事件
   */
  handleKey(key) {
    // 默认不处理，子类覆盖
    return false
  }

  /**
   * 设置焦点
   */
  focus() {
    this.focused = true
    this._dirty = true
  }

  /**
   * 移除焦点
   */
  blur() {
    this.focused = false
    this._dirty = true
  }

  /**
   * 更新边界
   */
  setBounds(x, y, width, height) {
    this.bounds = { x, y, width, height }
    this._dirty = true
  }

  /**
   * 标记需要重绘
   */
  markDirty() {
    this._dirty = true
    if (this.parent) this.parent.markDirty()
  }

  /**
   * 检查是否需要重绘
   */
  isDirty() {
    return this._dirty || this.children.some(c => c.isDirty())
  }

  /**
   * 清除脏标记
   */
  clearDirty() {
    this._dirty = false
    this.children.forEach(c => c.clearDirty())
  }
}

/**
 * 容器组件
 */
export class Container extends Component {
  constructor(options = {}) {
    super(options)
    this.layout = options.layout || 'vertical'
    this.gap = options.gap || 0
  }

  _render() {
    const parts = []
    for (const child of this.children) {
      if (child.visible) {
        parts.push(child.render())
      }
    }
    return parts.join(this.layout === 'vertical' ? '\n' : '')
  }

  /**
   * 获取焦点组件
   */
  getFocusedChild() {
    return this.children.find(c => c.focused) || null
  }

  /**
   * 设置下一个焦点
   */
  focusNext() {
    const current = this.getFocusedChild()
    const idx = current ? this.children.indexOf(current) : -1
    const next = this.children[(idx + 1) % this.children.length]
    if (current) current.blur()
    if (next) next.focus()
  }

  /**
   * 设置上一个焦点
   */
  focusPrev() {
    const current = this.getFocusedChild()
    const idx = current ? this.children.indexOf(current) : 0
    const prev = this.children[(idx - 1 + this.children.length) % this.children.length]
    if (current) current.blur()
    if (prev) prev.focus()
  }

  handleKey(key) {
    const focused = this.getFocusedChild()
    if (focused && focused.handleKey(key)) return true

    // Tab 切换焦点
    if (key.name === 'tab') {
      this.focusNext()
      return true
    }
    if (key.name === 'tab' && key.shift) {
      this.focusPrev()
      return true
    }

    return false
  }
}

/**
 * 文本组件
 */
export class Text extends Component {
  constructor(text, options = {}) {
    super(options)
    this.text = text
    this.color = options.color || 'reset'
    this.bold = options.bold || false
    this.dim = options.dim || false
    this.wrap = options.wrap !== false
  }

  _render() {
    let text = this.text
    if (this.wrap && this.bounds.width > 0) {
      text = this._wrapText(text, this.bounds.width)
    }
    return this._applyStyle(text)
  }

  _wrapText(text, maxWidth) {
    if (text.length <= maxWidth) return text
    const words = text.split(' ')
    const lines = []
    let line = ''
    for (const word of words) {
      if (line.length + word.length + 1 > maxWidth) {
        lines.push(line)
        line = word
      } else {
        line = line ? `${line} ${word}` : word
      }
    }
    if (line) lines.push(line)
    return lines.join('\n')
  }

  _applyStyle(text) {
    const codes = []
    if (this.bold) codes.push('1')
    if (this.dim) codes.push('2')
    const colorCodes = {
      red: '31', green: '32', yellow: '33', blue: '34',
      magenta: '35', cyan: '36', white: '37', gray: '90',
    }
    if (colorCodes[this.color]) codes.push(colorCodes[this.color])
    if (codes.length === 0) return text
    return `\x1b[${codes.join(';')}m${text}\x1b[0m`
  }
}

/**
 * 边框组件
 */
export class Border extends Component {
  constructor(child, options = {}) {
    super(options)
    this.addChild(child)
    this.title = options.title || ''
    this.style = options.style || 'single'
  }

  _render() {
    const child = this.children[0]
    if (!child) return ''

    const content = child.render()
    const lines = content.split('\n')
    const maxWidth = Math.max(...lines.map(l => this._stripAnsi(l).length))
    const width = Math.min(maxWidth + 4, this.bounds.width || 80)

    const chars = this.style === 'double'
      ? { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═', v: '║' }
      : { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│' }

    const parts = []
    // 顶部
    const titleStr = this.title ? ` ${this.title} ` : ''
    const topWidth = width - 2 - titleStr.length
    const leftTop = Math.floor(topWidth / 2)
    const rightTop = topWidth - leftTop
    parts.push(`${chars.tl}${chars.h.repeat(leftTop)}${titleStr}${chars.h.repeat(rightTop)}${chars.tr}`)

    // 内容
    for (const line of lines) {
      const padded = line.padEnd(maxWidth)
      parts.push(`${chars.v} ${padded} ${chars.v}`)
    }

    // 底部
    parts.push(`${chars.bl}${chars.h.repeat(width - 2)}${chars.br}`)

    return parts.join('\n')
  }

  _stripAnsi(str) {
    return str.replace(/\x1b\[[0-9;]*m/g, '')
  }
}
