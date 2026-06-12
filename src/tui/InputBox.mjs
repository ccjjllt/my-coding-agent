// ============================================================
// TUI InputBox — 多行文本编辑辑器
// ============================================================

import { cursor, color, c } from '../utils/ansi.mjs'

/**
 * 多行文本输入入框
 */
export class InputBox {
  constructor(options = {}) {
    this.placeholder = options.placeholder || ''
    this.maxHeight = options.maxHeight || 6
    this.onSubmit = options.onSubmit || (() => {})
    this.onChange = options.onChange || (() => {})

    this.lines = ['']
    this.cursorRow = 0
    this.cursorCol = 0
    this.scrollOffset = 0
    this.displayWidth = options.displayWidth || 80
    this._dirty = true
  }

  getText() {
    return this.lines.join('\n')
  }

  setText(text) {
    this.lines = text.split('\n')
    if (this.lines.length === 0) this.lines = ['']
    this.cursorRow = this.lines.length - 1
    this.cursorCol = this.lines[this.cursorRow].length
    this.scrollOffset = 0
    this._dirty = true
  }

  clear() {
    this.lines = ['']
    this.cursorRow = 0
    this.cursorCol = 0
    this.scrollOffset = 0
    this._dirty = true
  }

  handleKey(key) {
    const { name, ctrl, meta, shift } = key

    // 换行：Shift+Enter / Ctrl+J
    if ((name === 'return' && shift) || (name === 'j' && ctrl)) {
      this._insertNewline()
      return true
    }

    // 提交：Enter
    if (name === 'return' && !shift && !ctrl) {
      this.onSubmit(this.getText())
      return true
    }

    // 光标移动
    if (name === 'left') { this._moveLeft(); return true }
    if (name === 'right') { this._moveRight(); return true }
    if (name === 'up') { this._moveUp(); return true }
    if (name === 'down') { this._moveDown(); return true }
    if (name === 'home' || (name === 'a' && ctrl)) { this._moveToLineStart(); return true }
    if (name === 'end' || (name === 'e' && ctrl)) { this._moveToLineEnd(); return true }

    // 删除操作
    if (name === 'backspace') { this._deleteBackward(); return true }
    if (name === 'delete') { this._deleteForward(); return true }

    // Ctrl+W: 删除前一个单词
    if (name === 'w' && ctrl) { this._deleteWordBackward(); return true }

    // Ctrl+U: 删除到行首
    if (name === 'u' && ctrl) { this._deleteToLineStart(); return true }

    // Ctrl+K: 删除到行尾
    if (name === 'k' && ctrl) { this._deleteToLineEnd(); return true }

    // 普通字符输入
    if (!ctrl && !meta && ((name === 'char' && key.char) || (typeof name === 'string' && name.length === 1))) {
      this._insertChar(key.char || name)
      return true
    }

    return false
  }

  _insertChar(char) {
    const line = this.lines[this.cursorRow]
    this.lines[this.cursorRow] = line.slice(0, this.cursorCol) + char + line.slice(this.cursorCol)
    this.cursorCol++
    this._dirty = true
    this.onChange(this.getText())
  }

  _insertNewline() {
    const line = this.lines[this.cursorRow]
    const before = line.slice(0, this.cursorCol)
    const after = line.slice(this.cursorCol)
    this.lines[this.cursorRow] = before
    this.lines.splice(this.cursorRow + 1, 0, after)
    this.cursorRow++
    this.cursorCol = 0
    this._dirty = true
    this.onChange(this.getText())
  }

  _deleteBackward() {
    if (this.cursorCol > 0) {
      const line = this.lines[this.cursorRow]
      this.lines[this.cursorRow] = line.slice(0, this.cursorCol - 1) + line.slice(this.cursorCol)
      this.cursorCol--
    } else if (this.cursorRow > 0) {
      const prevLine = this.lines[this.cursorRow - 1]
      const currentLine = this.lines[this.cursorRow]
      this.cursorCol = prevLine.length
      this.lines[this.cursorRow - 1] = prevLine + currentLine
      this.lines.splice(this.cursorRow, 1)
      this.cursorRow--
    }
    this._dirty = true
    this.onChange(this.getText())
  }

  _deleteForward() {
    const line = this.lines[this.cursorRow]
    if (this.cursorCol < line.length) {
      this.lines[this.cursorRow] = line.slice(0, this.cursorCol) + line.slice(this.cursorCol + 1)
    } else if (this.cursorRow < this.lines.length - 1) {
      this.lines[this.cursorRow] = line + this.lines[this.cursorRow + 1]
      this.lines.splice(this.cursorRow + 1, 1)
    }
    this._dirty = true
    this.onChange(this.getText())
  }

  _deleteWordBackward() {
    const line = this.lines[this.cursorRow]
    const before = line.slice(0, this.cursorCol)
    const after = line.slice(this.cursorCol)
    const newBefore = before.replace(/\S+$/, '')
    this.lines[this.cursorRow] = newBefore + after
    this.cursorCol = newBefore.length
    this._dirty = true
    this.onChange(this.getText())
  }

  _deleteToLineStart() {
    const line = this.lines[this.cursorRow]
    this.lines[this.cursorRow] = line.slice(this.cursorCol)
    this.cursorCol = 0
    this._dirty = true
    this.onChange(this.getText())
  }

  _deleteToLineEnd() {
    const line = this.lines[this.cursorRow]
    this.lines[this.cursorRow] = line.slice(0, this.cursorCol)
    this._dirty = true
    this.onChange(this.getText())
  }

  _moveLeft() {
    if (this.cursorCol > 0) {
      this.cursorCol--
    } else if (this.cursorRow > 0) {
      this.cursorRow--
      this.cursorCol = this.lines[this.cursorRow].length
    }
    this._dirty = true
  }

  _moveRight() {
    const line = this.lines[this.cursorRow]
    if (this.cursorCol < line.length) {
      this.cursorCol++
    } else if (this.cursorRow < this.lines.length - 1) {
      this.cursorRow++
      this.cursorCol = 0
    }
    this._dirty = true
  }

  _moveUp() {
    if (this.cursorRow > 0) {
      this.cursorRow--
      this.cursorCol = Math.min(this.cursorCol, this.lines[this.cursorRow].length)
    }
    this._dirty = true
  }

  _moveDown() {
    if (this.cursorRow < this.lines.length - 1) {
      this.cursorRow++
      this.cursorCol = Math.min(this.cursorCol, this.lines[this.cursorRow].length)
    }
    this._dirty = true
  }

  _moveToLineStart() {
    this.cursorCol = 0
    this._dirty = true
  }

  _moveToLineEnd() {
    this.cursorCol = this.lines[this.cursorRow].length
    this._dirty = true
  }

  _getVisibleLines() {
    const maxLines = this.maxHeight
    const start = Math.max(0, this.lines.length - maxLines)
    return this.lines.slice(start)
  }

  render(startRow, width) {
    this.displayWidth = width
    const lines = []
    const visibleLines = this._getVisibleLines()
    const totalContentLines = Math.max(visibleLines.length, 1)

    // 输入入区域边框
    lines.push(`${c.gray('┌')}─`.repeat(1) + `${c.gray('─'.repeat(width - 2))}` + `${c.gray('┐')}`)

    // 内容容行
    for (let i = 0; i < visibleLines.length; i++) {
      const line = visibleLines[i]
      const displayLine = line || ' '
      lines.push(`${c.gray('│')} ${displayLine}${' '.repeat(Math.max(0, width - 4 - displayLine.length))} ${c.gray('│')}`)
    }

    // 空行填充
    for (let i = visibleLines.length; i < this.maxHeight; i++) {
      lines.push(`${c.gray('│')} ${' '.repeat(width - 4)} ${c.gray('│')}`)
    }

    // 底部边框
    lines.push(`${c.gray('└')}─`.repeat(1) + `${c.gray('─'.repeat(width - 2))}` + `${c.gray('┘')}`)

    // 提示信息
    lines.push(`${c.gray('  Enter to send · Shift+Enter for new line · / for commands')}`)

    return lines.join('\n')
  }
  /**
   * Compute a fuzzy match score for "needle" within "haystack".
   * - exact substring match: high score
   * - subsequence match: lower score
   * - no match: 0
   */
  _fuzzyScore(needle, haystack) {
    if (!needle) return 0
    const a = String(needle).toLowerCase()
    const b = String(haystack || '').toLowerCase()
    if (!b) return 0
    const idx = b.indexOf(a)
    if (idx >= 0) {
      // exact substring -- bonus if at start
      return 100 - idx
    }
    // subsequence: walk through b, advance for each matched needle char
    let i = 0, j = 0, gaps = 0
    let lastJ = -1
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        if (lastJ !== -1) gaps += j - lastJ - 1
        lastJ = j
        i++
      }
      j++
    }
    if (i < a.length) return 0
    return Math.max(1, 50 - gaps)
  }
}
