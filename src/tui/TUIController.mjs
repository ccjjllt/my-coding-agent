// ============================================================
// TUI Controller — 整合所有组件
// ============================================================

import { EventEmitter } from 'events'
import { c, color, cursor, box } from '../utils/ansi.mjs'
import { ScreenManager } from './ScreenManager.mjs'
import { InputBox } from './InputBox.mjs'
import { FileReference } from './FileReference.mjs'
import { ShellExecutor } from './ShellExecutor.mjs'
import { SlashCommands } from './SlashCommands.mjs'
import { KeybindManager } from './KeybindManager.mjs'

/**
 * 工作模式
 */
export const Mode = {
  BUILD: 'build',
  PLAN: 'plan',
}

/**
 * TUI 控制器
 */
export class TUIController extends EventEmitter {
  constructor(options = {}) {
    super()
    this.cwd = options.cwd || process.cwd()
    this.screen = new ScreenManager()
    this.input = new InputBox({
      placeholder: 'Type a message... (@ to reference files, ! for shell, / for commands)',
      onSubmit: (text) => this._handleSubmit(text),
      onChange: (text) => this._handleChange(text),
    })
    this.fileRef = new FileReference(this.cwd)
    this.shell = new ShellExecutor(this.cwd)
    this.slash = new SlashCommands()
    this.keybinds = new KeybindManager({ keybinds: options.keybinds })

    this.mode = Mode.BUILD
    this.isRunning = false
    this.outputLines = []
    this.maxOutputLines = 100

    this.autocomplete = {
      visible: false,
      results: [],
      selectedIndex: 0,
      triggerInfo: null,
    }

    this.screen.on('key', (key) => this._handleKey(key))
    this.screen.on('resize', () => this._render())
  }

  start() {
    this.screen.start()
    this._setupSlashCommands()
    this._render()
    this._showWelcome()
  }

  stop() {
    this.screen.stop()
  }

  appendOutput(text) {
    const lines = text.split('\n')
    this.outputLines.push(...lines)
    if (this.outputLines.length > this.maxOutputLines) {
      this.outputLines = this.outputLines.slice(-this.maxOutputLines)
    }
    this._render()
  }

  clearOutput() {
    this.outputLines = []
    this._render()
  }

  showStatus(message, type = 'info') {
    const prefix = {
      info: c.cyan('? '),
      success: c.green('? '),
      warning: c.yellow('? '),
      error: c.red('? '),
    }
    this.appendOutput(`${prefix[type] || prefix.info}${message}`)
  }

  _setupSlashCommands() {
    // 斜杠命令已在 SlashCommands 中定义
  }

  _showWelcome() {
    this.appendOutput('')
    this.appendOutput(c.cyan(c.bold('  Chovy Code')))
    this.appendOutput(c.gray('  AI Coding Assistant'))
    this.appendOutput('')
    this.appendOutput(c.gray('  Type your message below to get started.'))
    this.appendOutput(c.gray('  Use /help for available commands.'))
    this.appendOutput('')
  }

  _handleKey(key) {
    if (this.autocomplete.visible) {
      if (this._handleAutocompleteKey(key)) return
    }

    const action = this.keybinds.handleKey(key)
    if (action && this._handleAction(action)) return

    if (this.input.handleKey(key)) {
      this._render()
      return
    }

    this._handleGlobalKey(key)
  }

  _handleGlobalKey(key) {
    if (key.name === 'c' && key.ctrl) {
      this.emit('exit')
      return
    }

    if (key.name === 'l' && key.ctrl) {
      this.clearOutput()
      return
    }
  }

  _handleAction(action) {
    const slashByAction = {
      help_show: '/help',
      session_compact: '/compact',
      session_new: '/new',
      session_list: '/sessions',
      session_export: '/export',
      messages_undo: '/undo',
      messages_redo: '/redo',
      messages_copy: '/copy',
      model_list: '/model',
      theme_list: '/theme',
      status_view: '/status',
      init_project: '/init',
      tool_details: '/status',
    }

    if (action === 'app_exit' || action === 'exit') {
      this.emit('exit')
      return true
    }
    if (action === 'clear') {
      this.clearOutput()
      return true
    }
    if (action === 'command_list') {
      this._showCommandList()
      return true
    }
    if (action.startsWith('input_')) {
      const handled = this.input.handleAction?.(action)
      if (handled) this._render()
      return !!handled
    }
    if (slashByAction[action]) {
      this._handleSubmit(slashByAction[action])
      return true
    }
    return false
  }

  _showCommandList() {
    const commands = this.slash.list()
    this.appendOutput('')
    this.appendOutput(c.yellow(c.bold('Commands')))
    for (const command of commands) {
      const aliases = command.aliases?.length ? c.gray(` (${command.aliases.map(a => '/' + a).join(', ')})`) : ''
      this.appendOutput(`  ${c.cyan('/' + command.name)}${aliases} ${c.gray(command.description || '')}`)
    }
  }

  _handleAutocompleteKey(key) {
    if (key.name === 'up' || (key.name === 'k' && !key.ctrl)) {
      this.autocomplete.selectedIndex = Math.max(0, this.autocomplete.selectedIndex - 1)
      this._render()
      return true
    }
    if (key.name === 'down' || (key.name === 'j' && !key.ctrl)) {
      this.autocomplete.selectedIndex = Math.min(this.autocomplete.results.length - 1, this.autocomplete.selectedIndex + 1)
      this._render()
      return true
    }
    if (key.name === 'return' || key.name === 'tab') {
      this._selectAutocomplete()
      return true
    }
    if (key.name === 'escape') {
      this.autocomplete.visible = false
      this._render()
      return true
    }
    return false
  }

  _selectAutocomplete() {
    const selected = this.autocomplete.results[this.autocomplete.selectedIndex]
    if (selected && this.autocomplete.triggerInfo) {
      const { start, end } = this.autocomplete.triggerInfo
      const text = this.input.getText()
      const newText = text.slice(0, start) + selected.relativePath + text.slice(end)
      this.input.setText(newText)
    }
    this.autocomplete.visible = false
    this._render()
  }

  async _handleChange(text) {
    const detection = this.fileRef.detect(text, text.length)
    if (detection) {
      const results = await this.fileRef.search(detection.query)
      this.autocomplete = {
        visible: results.length > 0,
        results,
        selectedIndex: 0,
        triggerInfo: detection,
      }
    } else {
      this.autocomplete.visible = false
    }
    this._render()
  }

  _handleSubmit(text) {
    if (!text.trim()) return

    if (text.startsWith('/')) {
      const result = this.slash.execute(text)
      if (result) {
        if (result.action === 'clear') {
          this.clearOutput()
        } else if (result.action === 'exit') {
          this.emit('exit')
        } else if (result.content) {
          this.appendOutput(result.content)
        } else if (result.error) {
          this.showStatus(result.error, 'error')
        } else {
          this.emit('command', result)
        }
      }
      this.input.clear()
      this._render()
      return
    }

    this.emit('submit', { text, mode: this.mode })
    this.input.clear()
    this._render()
  }

  _render() {
    const stdout = process.stdout
    const width = stdout.columns || 80
    const height = stdout.rows || 24

    stdout.write('\x1b[2J\x1b[H')

    const outputHeight = height - 8
    const visibleOutput = this.outputLines.slice(-outputHeight)

    for (const line of visibleOutput) {
      stdout.write(line + '\n')
    }

    const remaining = outputHeight - visibleOutput.length
    for (let i = 0; i < remaining; i++) {
      stdout.write('\n')
    }

    stdout.write(c.gray('─'.repeat(width)) + '\n')

    stdout.write(this.input.render(0, width) + '\n')

    if (this.autocomplete.visible && this.autocomplete.results.length > 0) {
      stdout.write('\n')
      for (let i = 0; i < Math.min(5, this.autocomplete.results.length); i++) {
        const selected = i === this.autocomplete.selectedIndex
        const prefix = selected ? c.cyan('> ') : '  '
        stdout.write(prefix + this.autocomplete.results[i].relativePath + '\n')
      }
    }
  }

  _handleInterrupt() {
    if (this.isRunning) {
      this.isRunning = false
      this.showStatus('Interrupted by user', 'warning')
    }
  }
}
