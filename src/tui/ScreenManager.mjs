// ============================================================
// TUI ScreenManager - raw terminal input and ANSI screen control
// ============================================================

import { EventEmitter } from 'events'
import { cursor } from '../utils/ansi.mjs'

export class ScreenManager extends EventEmitter {
  constructor(options = {}) {
    super()
    this.stdin = options.stdin || process.stdin
    this.stdout = options.stdout || process.stdout
    this.columns = this.stdout.columns || 80
    this.rows = this.stdout.rows || 24
    this.rawMode = false
    this.running = false
    this.useAlternateScreen = options.useAlternateScreen !== false
    this._onResize = this._onResize.bind(this)
    this._onData = this._onData.bind(this)
  }

  start() {
    if (this.rawMode) return
    this.rawMode = true
    this.running = true

    if (this.useAlternateScreen) this.stdout.write('\x1b[?1049h')
    this.stdout.write(cursor.hide)

    if (typeof this.stdin.setEncoding === 'function') this.stdin.setEncoding('utf-8')
    if (this.stdin.isTTY && typeof this.stdin.setRawMode === 'function') this.stdin.setRawMode(true)
    if (typeof this.stdin.resume === 'function') this.stdin.resume()

    this.stdin.on('data', this._onData)
    this.stdout.on?.('resize', this._onResize)
  }

  stop() {
    if (!this.rawMode) return
    this.rawMode = false
    this.running = false

    this.stdin.removeListener('data', this._onData)
    this.stdout.removeListener?.('resize', this._onResize)

    if (this.stdin.isTTY && typeof this.stdin.setRawMode === 'function') this.stdin.setRawMode(false)
    if (typeof this.stdin.pause === 'function') this.stdin.pause()

    this.stdout.write(cursor.show)
    if (this.useAlternateScreen) this.stdout.write('\x1b[?1049l')
  }

  _onResize() {
    this.columns = this.stdout.columns || 80
    this.rows = this.stdout.rows || 24
    this.emit('resize', { columns: this.columns, rows: this.rows })
  }

  _onData(data) {
    const text = String(data)
    let i = 0

    while (i < text.length) {
      // D1 修复：用 codePointAt 而非 charCodeAt。CJK/emoji 等 BMP 外字符在 JS 字符串里
      // 是 UTF-16 代理对（两个 char），charCodeAt 只返回半代理 → 中文输入损坏（emit 半个字符）。
      // codePointAt 返回完整码点；遇到高位代理（>= 0xD800）跳过紧跟的低位代理。
      const code = text.codePointAt(i)

      if (code === 0x1b) {
        i = this._readEscapeSequence(text, i)
        continue
      }

      if (code === 0x7f) {
        this.emit('key', { name: 'backspace', ctrl: false, alt: false, meta: false, shift: false })
        i++
        continue
      }

      if (code < 0x20) {
        this._emitControlKey(code)
        i++
        continue
      }

      // 取完整字符（BMP 内 1 char，代理对 2 char）。String.fromCodePoint 保证 emit 完整字符。
      const char = String.fromCodePoint(code)
      this.emit('key', { name: 'char', key: char, char, ctrl: false, alt: false, meta: false, shift: false })
      i += code >= 0x10000 ? 2 : 1
    }
  }

  _readEscapeSequence(text, index) {
    if (index + 1 >= text.length) {
      this.emit('key', { name: 'escape', ctrl: false, alt: false, meta: false, shift: false })
      return index + 1
    }

    if (text[index + 1] !== '[') {
      const char = text[index + 1]
      this.emit('key', { name: char, key: char, char, ctrl: false, alt: true, meta: true, shift: false })
      return index + 2
    }

    let seq = ''
    let i = index + 2
    while (i < text.length && text.charCodeAt(i) >= 0x20 && text.charCodeAt(i) <= 0x3f) {
      seq += text[i]
      i++
    }
    if (i < text.length) seq += text[i++]
    this._emitCsiKey(seq)
    return i
  }

  _emitCsiKey(seq) {
    const final = seq.slice(-1)
    const rawParams = seq.slice(0, -1).split(';').filter(Boolean)
    const params = rawParams.map(Number)
    const modifiers = decodeCsiModifiers(params[1])

    const arrows = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end' }
    if (arrows[final]) {
      this.emit('key', { name: arrows[final], ...modifiers })
      return
    }

    if (final === '~') {
      const special = { 1: 'home', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown', 7: 'home', 8: 'end' }[params[0]]
      if (special) {
        this.emit('key', { name: special, ...modifiers })
        return
      }
    }

    this.emit('key', { name: 'unknown', raw: seq, ...modifiers })
  }

  _emitControlKey(code) {
    const ctrlMap = {
      0x00: 'space',
      0x01: 'a',
      0x02: 'b',
      0x03: 'c',
      0x04: 'd',
      0x05: 'e',
      0x06: 'f',
      0x07: 'g',
      0x08: 'backspace',
      0x09: 'tab',
      0x0a: 'j',
      0x0b: 'k',
      0x0c: 'l',
      0x0d: 'return',
      0x0e: 'n',
      0x0f: 'o',
      0x10: 'p',
      0x11: 'q',
      0x12: 'r',
      0x13: 's',
      0x14: 't',
      0x15: 'u',
      0x16: 'v',
      0x17: 'w',
      0x18: 'x',
      0x19: 'y',
      0x1a: 'z',
      0x1b: 'escape',
      0x1c: '\\',
      0x1d: ']',
      0x1e: '^',
      0x1f: '_',
    }
    const name = ctrlMap[code] || 'unknown'
    const ctrl = name !== 'return'
    this.emit('key', { name, ctrl, alt: false, meta: false, shift: false })
  }
}

function decodeCsiModifiers(value) {
  const mod = Number(value || 1) - 1
  return {
    shift: !!(mod & 1),
    alt: !!(mod & 2),
    meta: false,
    ctrl: !!(mod & 4),
  }
}
