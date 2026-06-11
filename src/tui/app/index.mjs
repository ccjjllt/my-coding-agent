// ============================================================
// TUI Application — 现代化 TUI 应用
// 参考 MiMo-Code 的架构设计
// ============================================================

import { EventEmitter } from 'events'
import { Component, Container, Text } from '../core/index.mjs'
import { Logo, Spinner, StatusBar, Dialog, Message, Style } from '../core/styled.mjs'
import { ScreenManager } from '../ScreenManager.mjs'
import { InputBox } from '../InputBox.mjs'

/**
 * TUI 应用状态
 */
export const AppState = {
  IDLE: 'idle',
  THINKING: 'thinking',
  EXECUTING: 'executing',
  DIALOG: 'dialog',
}

/**
 * 现代化 TUI 应用
 */
export class TUIApp extends EventEmitter {
  constructor(options = {}) {
    super()
    this.cwd = options.cwd || process.cwd()
    this.model = options.model || 'default'
    this.provider = options.provider || null

    // 核心组件
    this.screen = new ScreenManager()
    this.input = new InputBox({
      placeholder: 'Type a message... (@ files, ! shell, / commands)',
      onSubmit: (text) => this._handleSubmit(text),
    })

    // UI 组件
    this.logo = new Logo()
    this.spinner = new Spinner()
    this.statusBar = new StatusBar()
    this.dialog = new Dialog()

    // 组件容器
    this.root = new Container({ layout: 'vertical' })
    this.messageArea = new Container({ layout: 'vertical' })
    this.messageArea.id = 'message-area'

    this.root.addChild(this.logo)
    this.root.addChild(this.messageArea)

    // 状态
    this.state = AppState.IDLE
    this.messages = []
    this.maxMessages = 100

    // 事件处理
    this.screen.on('key', (key) => this._handleKey(key))
    this.screen.on('resize', () => this._render())
  }

  /**
   * 启动应用
   */
  start() {
    this.screen.start()
    this._render()
    this._showWelcome()
  }

  /**
   * 停止应用
   */
  stop() {
    this.spinner.stop()
    this.screen.stop()
  }

  /**
   * 显示欢迎消息
   */
  _showWelcome() {
    const welcome = new Message({
      role: 'assistant',
      content: `Welcome to ${Style.TEXT_HIGHLIGHT_BOLD}Chovy Code${Style.RESET}!\n\nI'm your AI coding assistant. I can help you with:\n  • Reading and editing files\n  • Running shell commands\n  • Searching code\n  • And much more...\n\nType your message below to get started.`,
    })
    this.messageArea.addChild(welcome)
    this._render()
  }

  /**
   * 添加消息
   */
  addMessage(role, content, options = {}) {
    const msg = new Message({
      role,
      content,
      model: options.model || this.model,
      tokens: options.tokens,
      timestamp: new Date(),
    })
    this.messages.push(msg)
    this.messageArea.addChild(msg)

    // 限制消息数量
    if (this.messageArea.children.length > this.maxMessages) {
      const removed = this.messageArea.children.shift()
      this.messages.shift()
    }

    this._render()
  }

  /**
   * 显示思考状态
   */
  showThinking(message = 'Thinking...') {
    this.state = AppState.THINKING
    this.spinner.start(message)
    this._render()
  }

  /**
   * 隐藏思考状态
   */
  hideThinking() {
    this.spinner.stop()
    this.state = AppState.IDLE
    this._render()
  }

  /**
   * 显示对话框
   */
  async showDialog(options) {
    this.dialog = new Dialog(options)
    this.dialog.visible = true
    this.state = AppState.DIALOG
    this._render()

    return new Promise((resolve) => {
      const checkResult = () => {
        if (this.dialog.result !== null) {
          resolve(this.dialog.result)
        } else {
          setTimeout(checkResult, 50)
        }
      }
      checkResult()
    })
  }

  /**
   * 更新状态栏
   */
  setStatus(left, right) {
    this.statusBar.setLeft(left)
    this.statusBar.setRight(right)
    this._render()
  }

  /**
   * 处理按键
   */
  _handleKey(key) {
    // 对话框模式
    if (this.state === AppState.DIALOG) {
      this.dialog.handleKey(key)
      this._render()
      return
    }

    // 输入框处理
    if (this.input.handleKey(key)) {
      this._render()
      return
    }

    // 全局快捷键
    this._handleGlobalKey(key)
  }

  /**
   * 处理全局快捷键
   */
  _handleGlobalKey(key) {
    // Ctrl+C: 退出
    if (key.name === 'c' && key.ctrl) {
      this.emit('exit')
      return
    }

    // Ctrl+L: 清屏
    if (key.name === 'l' && key.ctrl) {
      this.messageArea.children = []
      this.messages = []
      this._render()
      return
    }

    // Ctrl+K: 清空输入
    if (key.name === 'k' && key.ctrl) {
      this.input.clear()
      this._render()
      return
    }
  }

  /**
   * 处理提交
   */
  _handleSubmit(text) {
    if (!text.trim()) return

    // 检查斜杠命令
    if (text.startsWith('/')) {
      this._handleSlashCommand(text)
      return
    }

    this.addMessage('user', text)
    this.input.clear()
    this.emit('submit', { text, model: this.model })
  }

  /**
   * 处理斜杠命令
   */
  _handleSlashCommand(text) {
    const [cmd, ...args] = text.slice(1).split(' ')
    this.emit('command', { command: cmd, args: args.join(' ') })
  }

  /**
   * 渲染
   */
  _render() {
    const stdout = process.stdout
    const width = stdout.columns || 80
    const height = stdout.rows || 24

    // 清屏
    stdout.write('\x1b[2J\x1b[H')

    // 计算布局
    const statusBarHeight = 1
    const inputHeight = 3
    const messageAreaHeight = height - statusBarHeight - inputHeight - 8 // 8 for logo

    // 设置边界
    this.messageArea.setBounds(0, 0, width, messageAreaHeight)
    this.statusBar.setBounds(0, height - statusBarHeight, width, statusBarHeight)

    // 渲染各部分
    const parts = []

    // Logo（首次显示）
    if (this.messages.length === 0) {
      parts.push(this.logo.render())
    }

    // 消息区域
    for (const child of this.messageArea.children) {
      if (child.visible) {
        parts.push(child.render())
      }
    }

    // 加载指示器
    if (this.spinner.visible) {
      parts.push(this.spinner.render())
    }

    // 输入框
    parts.push('')
    parts.push(`${Style.TEXT_HIGHLIGHT_BOLD}> ${Style.RESET}${this.input.getText() || Style.TEXT_DIM + this.input.placeholder + Style.RESET}`)

    // 状态栏
    parts.push(this.statusBar.render())

    // 输出
    stdout.write(parts.join('\n'))

    this.messageArea.clearDirty()
  }
}
