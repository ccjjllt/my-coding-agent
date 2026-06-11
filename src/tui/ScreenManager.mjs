// ============================================================
// TUI ScreenManager — 原始终端输入入捕获 + ANSI 渲染
// ============================================================

import { cursor, color } from '../utils/ansi.mjs'
import { EventEmitter } from 'events'

/**
 * TUI 屏幕幕管理器
 * - 原始模式输入入捕获（逐键）
 * - ANSI 转义码渲染
 * - 光标管理与屏幕幕刷新
 */
export class ScreenManager extends EventEmitter {
  constructor() {
    super()
    this.stdin = process.stdin
    this.stdout = process.stdout
    this.columns = process.stdout.columns || 80
    this.rows = process.stdout.rows || 24
    this.rawMode = false
    this.running = false
    this._onResize = this._onResize.bind(this)
    this._onData = this._onData.bind(this)
  }

  /**
   * 启动屏幕幕管理器，进入原始模式
   */
  start() {
    if (this.rawMode) return
    this.rawMode = true
    this.running = true

    // 保存当前终端状态
    this.stdout.write('\x1b[?1049h') // 切换到备用屏幕
    this.stdout.write(cursor.hide)

    // 只在 TTY 环境下启用原始模式
    if (this.stdin.isTTY) {
      this.stdin.setRawMode(true)
      this.stdin.resume()
      this.stdin.setEncoding('utf-8')
    } else {
      this.stdin.resume()
      this.stdin.setEncoding('utf-8')
    }

    // 监听输入和窗口大小变化
    this.stdin.on('data', this._onData)
    process.stdout.on('resize', this._onResize)
  }

  /**
   * 停止屏幕管理器，恢复终端
   */
  stop() {
    if (!this.rawMode) return
    this.rawMode = false
    this.running = false

    this.stdin.removeListener('data', this._onData)
    process.stdout.removeListener('resize', this._onResize)

    // 只在 TTY 环境下恢复原始模式
    if (this.stdin && typeof this.stdin.setRawMode === 'function') {
      this.stdin.setRawMode(false)
    }
    this.stdin.pause()

    this.stdout.write(cursor.show)
    this.stdout.write('\x1b[?1049l') // 恢复主屏幕
  }

  /**
   * 停止屏幕管理器，恢复终端
   */
  stop() {
    if (!this.rawMode) return
    this.rawMode = false
    this.running = false

    this.stdin.removeListener('data', this._onData)
    process.stdout.removeListener('resize', this._onResize)

    // 只在 TTY 环境下恢复原始模式
    if (this.stdin && typeof this.stdin.setRawMode === 'function') {
      this.stdin.setRawMode(false)
    }
    this.stdin.pause()

    this.stdout.write(cursor.show)
    this.stdout.write('\x1b[?1049l') // 恢复主屏幕
  }

  /**
   * 处理窗口大小变化
   */
  _onResize() {
    this.columns = process.stdout.columns || 80
    this.rows = process.stdout.rows || 24
    this.emit('resize', { columns: this.columns, rows: this.rows })
  }

  /**
   * 解析原始输入入为按键事件件
   * 支持：普通字符、控制键、方向键、功能键
   */
  _onData(data) {
    const len = data.length
    let i = 0

    while (i < len) {
      const code = data.charCodeAt(i)

      // ESC 序列
      if (code === 0x1b) {
        // ESC 单独按下
        if (i + 1 >= len || data.charCodeAt(i + 1) !== '[') {
          this.emit('key', { name: 'escape', ctrl: false, meta: false, shift: false })
          i++
          continue
        }

        // CSI 序列 (ESC [ ...)
        let seq = ''
        i += 2 // 跳过 ESC [
        while (i < len && data.charCodeAt(i) >= 0x20 && data.charCodeAt(i) <= 0x3f) {
          seq += data[i]
          i++
        }
        if (i < len) {
          seq += data[i] // 最终字符
          i++
        }

        // 解析 CSI 序列
        const params = seq.slice(0, -1).split(';').map(Number)
        const final = seq.slice(-1)

        // 方向键
        if (final === 'A') this.emit('key', { name: 'up', ctrl: false, meta: false, shift: false })
        else if (final === 'B') this.emit('key', { name: 'down', ctrl: false, meta: false, shift: false })
        else if (final === 'C') this.emit('key', { name: 'right', ctrl: false, meta: false, shift: false })
        else if (final === 'D') this.emit('key', { name: 'left', ctrl: false, meta: false, shift: false })
        // Home/End
        else if (final === 'H') this.emit('key', { name: 'home', ctrl: false, meta: false, shift: false })
        else if (final === 'F') this.emit('key', { name: 'end', ctrl: false, meta: false, shift: false })
        // Delete
        else if (final === '~' && params[0] === 3) this.emit('key', { name: 'delete', ctrl: false, meta: false, shift: false })
        // Page Up/Down
        else if (final === '~' && params[0] === 5) this.emit('key', { name: 'pageup', ctrl: false, meta: false, shift: false })
        else if (final === '~' && params[0] === 6) this.emit('key', { name: 'pagedown', ctrl: false, meta: false, shift: false })
        // 其他序列
        else this.emit('key', { name: 'unknown', raw: seq, ctrl: false, meta: false, shift: false })

        continue
      }

      // 控制字符
      if (code < 0x20) {
        const ctrlMap = {
          0x00: 'space', // Ctrl+Space
          0x01: 'a', // Ctrl+A
          0x02: 'b', // Ctrl+B
          0x03: 'c', // Ctrl+C
          0x04: 'd', // Ctrl+D
          0x05: 'e', // Ctrl+E
          0x06: 'f', // Ctrl+F
          0x07: 'g', // Ctrl+G
          0x08: 'backspace', // Ctrl+H
          0x09: 'tab', // Ctrl+I
          0x0a: 'return', // Ctrl+J
          0x0b: 'k', // Ctrl+K
          0x0c: 'l', // Ctrl+L
          0x0d: 'return', // Ctrl+M
          0x0e: 'n', // Ctrl+N
          0x0f: 'o', // Ctrl+O
          0x10: 'p', // Ctrl+P
          0x11: 'q', // Ctrl+Q
          0x12: 'r', // Ctrl+R
          0x13: 's', // Ctrl+S
          0x14: 't', // Ctrl+T
          0x15: 'u', // Ctrl+U
          0x16: 'v', // Ctrl+V
          0x17: 'w', // Ctrl+W
          0x18: 'x', // Ctrl+X
          0x19: 'y', // Ctrl+Y
          0x1a: 'z', // Ctrl+Z
          0x1b: 'escape', // ESC
          0x1c: '\\', // Ctrl+\
          0x1d: ']', // Ctrl+]
          0x1e: '^', // Ctrl+^
          0x1f: '_', // Ctrl+_
        }
        const name = ctrlMap[code] || 'unknown'
        this.emit('key', { name, ctrl: true, meta: false, shift: false })
        i++
        continue
      }

      // 普通字符
      if (code === 0x7f) {
        // DEL (Backspace)
        this.emit('key', { name: 'backspace', ctrl: false, meta: false, shift: false })
        i++
        continue
      }

      // 普通可打印字符
      this.emit('key', { name: 'char', ctrl: false, meta: false, shift: false, char: data[i] })
      i++
    }
  }
}
