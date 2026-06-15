// ============================================================
// Chovy Code TUI application
// ============================================================

import { EventEmitter } from 'events'
import { applyTheme, listThemes, Spinner, StatusBar, Dialog, Message } from '../core/styled.mjs'
import { ScreenManager } from '../ScreenManager.mjs'
import { InputBox } from '../InputBox.mjs'
import { SlashCommands } from '../SlashCommands.mjs'
import { KeybindManager } from '../KeybindManager.mjs'
import { MascotManager } from '../MascotManager.mjs'
import { FileReference } from '../FileReference.mjs'
import { TUILayoutRenderer } from './TUILayoutRenderer.mjs'

export const AppState = {
  IDLE: 'idle',
  THINKING: 'thinking',
  EXECUTING: 'executing',
  DIALOG: 'dialog',
}

export class TUIApp extends EventEmitter {
  constructor(options = {}) {
    super()
    this.cwd = options.cwd || process.cwd()
    this.model = options.model || 'default'
    this.provider = options.provider || null
    this.mode = options.mode || 'build'
    this.permissionMode = options.permissionMode || 'default'
    this.theme = applyTheme(options.theme || 'terminal') || 'terminal'
    this.sessionId = options.sessionId || null
    this.version = options.version || '2.0.0'

    this.screen = new ScreenManager()
    this.input = new InputBox({
      placeholder: 'Ask Chovy to build, inspect, edit, run, or /help',
      onSubmit: (text) => this._handleSubmit(text),
      onChange: (text) => { void this.updateSuggestions(text) },
      maxHeight: 5,
    })
    // P0-3 清理：移除死成员 this.logo / this.root / this.messageArea。
    //   - logo：从未被任何渲染路径读取（header 自绘品牌）。
    //   - root：Container 实例从未被遍历/渲染。
    //   - messageArea：addChild 存了 children，但 renderBody 直接遍历 this.messages，
    //     messageArea.children 是纯冗余副本，白占内存。
    this.spinner = new Spinner({ onFrame: () => this._render() })
    this.statusBar = new StatusBar()
    this.dialog = new Dialog({ visible: false })
    this.slash = new SlashCommands()
    this.keybinds = new KeybindManager(options.keybinds || {})
    this.mascot = new MascotManager(options.mascot || {})
    this.fileRef = new FileReference(this.cwd)
    this.layout = new TUILayoutRenderer(this)

    this.state = AppState.IDLE
    this.messages = []
    this.maxMessages = options.maxMessages || 220
    this.scrollOffset = 0
    this.liveAssistant = ''
    // D5：流式思考块（推理）累积缓冲。
    this.liveThinking = ''
    this.suggestions = {
      visible: false,
      type: null,
      items: [],
      selectedIndex: 0,
      trigger: null,
    }
    this.suggestionSeq = 0
    this.metrics = {
      tokens: 0,
      contextPercent: 0,
      costUSD: 0,
      toolsRunning: 0,
      toolsDone: 0,
      compactCount: 0,
      lastTool: null,
      lastEvent: 'Ready',
    }
    this.toolEvents = []
    this.maxToolEvents = options.maxToolEvents || 80
    this._toolSeq = 0
    this._toolStack = []
    this.dialogQueue = []
    this._activeDialog = null
    this.leftStatus = []
    this.rightStatus = []
    this.started = false
    this._lastFrame = null
    this._lastFrameSize = null

    this.screen.on('key', (key) => this._handleKey(key))
    this.screen.on('resize', () => this._render())
  }

  start() {
    this.started = true
    this.screen.start()
    this._showWelcome()
    this._render()
  }

  stop() {
    this.spinner.stop()
    this.mascot.destroy?.()
    this.screen.stop()
  }

  _showWelcome() {
    if (this.messages.length) return
    this.addMessage('system', [
      'Welcome to Chovy Code.',
      'The TUI is connected to the full agent runtime: tools, memory, sessions, modes, sub-agents, shell commands, and file references.',
      'Use /help for commands, !command for shell, and @path to attach workspace files.',
    ].join('\n'), { kind: 'welcome', silent: true })
  }

  addMessage(role, content, options = {}) {
    const msg = new Message({
      role,
      content: String(content || ''),
      model: options.model || (role === 'assistant' ? this.model : null),
      tokens: options.tokens,
      timestamp: new Date(),
      kind: options.kind,
    })
    this.messages.push(msg)
    while (this.messages.length > this.maxMessages) this.messages.shift()
    if (!options.keepScroll) this.scrollOffset = 0
    if (!options.silent) this._render()
  }

  appendAssistantDelta(text) {
    this.liveAssistant += text || ''
    this.metrics.lastEvent = 'Streaming response'
    this.mascot.setScene('thinking')
    this._render()
  }

  appendPromptText(text, { submit = false } = {}) {
    const next = this.input.appendText(String(text || ''), { separator: this.input.getText().trim() ? ' ' : '' })
    this.metrics.lastEvent = submit ? 'Prompt appended and submitted' : 'Prompt appended'
    this._clearSuggestions()
    this._render()
    if (submit) this._handleSubmit(next)
    else void this.updateSuggestions(next)
    return next
  }

  async updateSuggestions(text = this.input.getText()) {
    const seq = ++this.suggestionSeq
    const cursorPos = this._cursorOffset()
    const fileTrigger = this.fileRef.detect(text, cursorPos)
    if (fileTrigger) {
      const items = await this.fileRef.search(fileTrigger.query)
      if (seq !== this.suggestionSeq) return
      this.suggestions = {
        visible: items.length > 0,
        type: 'file',
        items: items.slice(0, 6),
        selectedIndex: 0,
        trigger: fileTrigger,
      }
      this._render()
      return
    }

    const commandTrigger = this._detectCommandTrigger(text, cursorPos)
    if (commandTrigger) {
      const items = this.slash.getSuggestions(commandTrigger.query).slice(0, 6)
      if (seq !== this.suggestionSeq) return
      this.suggestions = {
        visible: items.length > 0,
        type: 'command',
        items,
        selectedIndex: 0,
        trigger: commandTrigger,
      }
      this._render()
      return
    }

    this._clearSuggestions()
    this._render()
  }

  finishAssistantMessage(options = {}) {
    const text = this.liveAssistant.trimEnd()
    this.liveAssistant = ''
    if (text) this.addMessage('assistant', text, options)
  }

  // D5：流式思考块（推理）累积与沉淀。
  appendThinkingDelta(text) {
    this.liveThinking += text || ''
    this.metrics.lastEvent = 'Thinking'
    this.mascot.setScene('thinking')
    this._render()
  }

  finishThinkingMessage() {
    const text = this.liveThinking.trimEnd()
    this.liveThinking = ''
    if (text) this.addMessage('assistant', text, { kind: 'thinking' })
  }

  showThinking(message = 'Thinking...') {
    this.state = AppState.THINKING
    this.metrics.lastEvent = message
    this.mascot.setScene('thinking')
    this.spinner.start(message)
    this._render()
  }

  showExecuting(message = 'Using tool...') {
    this.state = AppState.EXECUTING
    this.metrics.lastEvent = message
    this.mascot.setScene('tool')
    this.spinner.start(message)
    this._render()
  }

  startTool(message = 'Using tool...', details = {}) {
    this.metrics.toolsRunning++
    const event = this._recordToolStart(message, details)
    this.showExecuting(message)
    return event.id
  }

  finishTool(message = 'Tool completed', details = {}) {
    this.metrics.toolsRunning = Math.max(0, this.metrics.toolsRunning - 1)
    this.metrics.toolsDone++
    this.metrics.lastEvent = message
    this._recordToolFinish(message, details)
    this._render()
  }

  _recordToolStart(message, details = {}) {
    const event = {
      id: ++this._toolSeq,
      name: details.name || inferToolName(message),
      label: message,
      status: 'running',
      startedAt: Date.now(),
      durationMs: null,
      input: compactPreview(details.input),
      rawInput: rawPreview(details.input),
      output: '',
      rawOutput: '',
    }
    this.toolEvents.push(event)
    this._toolStack.push(event.id)
    while (this.toolEvents.length > this.maxToolEvents) this.toolEvents.shift()
    return event
  }

  _recordToolFinish(message, details = {}) {
    const id = details.id || this._toolStack.pop()
    const event = this.toolEvents.find(item => item.id === id)
    if (!event) return
    event.status = details.status || (/fail|error|denied/i.test(message) ? 'failed' : 'done')
    if (details.input !== undefined) {
      event.input = compactPreview(details.input)
      event.rawInput = rawPreview(details.input)
    }
    event.output = compactPreview(details.result || details.output)
    event.rawOutput = rawPreview(details.result || details.output)
    event.endedAt = Date.now()
    event.durationMs = event.endedAt - event.startedAt
    event.label = message || event.label
    this._toolStack = this._toolStack.filter(item => item !== id)
  }

  startActivity(message = 'Working...') {
    this.showExecuting(message)
  }

  finishActivity(message = 'Done') {
    this.metrics.lastEvent = message
    if (this.metrics.toolsRunning === 0) {
      this.state = AppState.IDLE
      this.spinner.stop()
      this.mascot.setScene('success')
    }
    this._render()
  }

  hideThinking() {
    this.spinner.stop()
    this.state = AppState.IDLE
    this.mascot.setScene('idle')
    this._render()
  }

  markSuccess(message = 'Turn completed') {
    this.metrics.lastEvent = message
    this.state = AppState.IDLE
    this.spinner.stop()
    this.mascot.setScene('success')
    this._render()
  }

  markError(message = 'Error') {
    this.metrics.lastEvent = message
    this.state = AppState.IDLE
    this.spinner.stop()
    this.mascot.setScene('error')
    this._render()
  }

  // D3 修复：中断是用户意图，不是错误。用 idle 状态 + cancelled 文案，
  // 区别于 markError（红色 error 吉祥物）。
  markCancelled(message = 'Cancelled') {
    this.metrics.lastEvent = message
    this.state = AppState.IDLE
    this.spinner.stop()
    this.mascot.setScene('idle')
    this._render()
  }

  updateMetrics(patch = {}) {
    this.metrics = { ...this.metrics, ...patch }
    this._render()
  }

  setSession(sessionId) {
    this.sessionId = sessionId
    this._render()
  }

  setRuntime({ model, provider, mode, permissionMode } = {}) {
    if (model) this.model = model
    if (provider) this.provider = provider
    if (mode) this.mode = mode
    if (permissionMode) this.permissionMode = permissionMode
    this._render()
  }

  setTheme(name) {
    const applied = applyTheme(name)
    if (!applied) return null
    this.theme = applied
    this._render()
    return applied
  }

  getThemes() {
    return listThemes()
  }

  setStatus(left, right) {
    this.leftStatus = Array.isArray(left) ? left : [left]
    this.rightStatus = Array.isArray(right) ? right : [right]
    this.statusBar.setLeft(this.leftStatus)
    this.statusBar.setRight(this.rightStatus)
    this._render()
  }

  async showDialog(options) {
    return new Promise((resolve) => {
      this.dialogQueue.push({ options, resolve })
      this._showNextDialog()
    })
  }

  _showNextDialog() {
    if (this._activeDialog || this.dialog.visible) return
    const request = this.dialogQueue.shift()
    if (!request) return

    const previousState = this.state
    this._activeDialog = { ...request, previousState }
    this.dialog = new Dialog(request.options)
    this.dialog.visible = true
    this.state = AppState.DIALOG
    this._render()

    const timer = setInterval(() => {
      if (this.dialog.result !== null || !this.dialog.visible) {
        clearInterval(timer)
        const active = this._activeDialog
        const result = this.dialog.result
        this._activeDialog = null
        this.state = active?.previousState || AppState.IDLE
        active?.resolve(result)
        this._render()
        this._showNextDialog()
      }
    }, 50)
  }

  clearMessages() {
    this.messages = []
    this.liveAssistant = ''
    this.scrollOffset = 0
    this._render()
  }

  _handleKey(key) {
    if (this.state === AppState.DIALOG) {
      this.dialog.handleKey(key)
      this._render()
      return
    }

    if (this.suggestions.visible && this._handleSuggestionKey(key)) return

    const action = this.keybinds.handleKey(key)
    if (action && this._handleAction(action)) return

    if (this.input.handleKey(key)) {
      this._render()
      return
    }

    if (key.name === 'pageup') {
      this.scrollOffset += 8
      this._render()
      return
    }
    if (key.name === 'pagedown') {
      this.scrollOffset = Math.max(0, this.scrollOffset - 8)
      this._render()
    }
  }

  _handleAction(action) {
    const actionName = typeof action === 'string' ? action : action?.action
    switch (actionName) {
      case 'exit':
      case 'app_exit':
        this.emit('exit')
        return true
      case 'clear':
        this.emit('command', { command: 'clear', args: '' })
        return true
      case 'command_list':
        this.emit('command', { command: 'help', args: '' })
        return true
      case 'session_compact':
        this.emit('command', { command: 'compact', args: '' })
        return true
      case 'session_new':
        this.emit('command', { command: 'new', args: '' })
        return true
      case 'session_list':
        this.emit('command', { command: 'sessions', args: '' })
        return true
      case 'session_export':
        this.emit('command', { command: 'export', args: '' })
        return true
      case 'messages_undo':
        this.emit('command', { command: 'rewind', args: '' })
        return true
      case 'messages_redo':
        this.emit('command', { command: 'redo', args: '' })
        return true
      case 'messages_copy':
        this.emit('command', { command: 'copy', args: '' })
        return true
      case 'model_list':
        this.emit('command', { command: 'models', args: '' })
        return true
      case 'theme_list':
        this.emit('command', { command: 'theme', args: '' })
        return true
      case 'status_view':
        this.emit('command', { command: 'status', args: '' })
        return true
      case 'help_show':
        this.emit('command', { command: 'help', args: '' })
        return true
      case 'init_project':
        this.emit('command', { command: 'init', args: '' })
        return true
      case 'tool_details':
        this.emit('command', { command: 'status', args: '' })
        return true
      case 'editor_open':
        this.emit('command', { command: 'watch', args: '' })
        return true
      case 'input_clear':
      case 'clearInput':
        this.input.clear()
        this._render()
        return true
      default:
        return this.input.handleAction?.(actionName) || false
    }
  }

  _handleSubmit(text) {
    const raw = String(text || '')
    if (!raw.trim()) return
    if (raw.trimStart().startsWith('/')) {
      this.input.clear()
      this._clearSuggestions()
      this._handleSlashCommand(raw.trim())
      return
    }
    this.addMessage('user', raw)
    this.input.clear()
    this._clearSuggestions()
    this.emit('submit', { text: raw, model: this.model })
  }

  _handleSuggestionKey(key) {
    if (key.name === 'up') {
      this.suggestions.selectedIndex = Math.max(0, this.suggestions.selectedIndex - 1)
      this._render()
      return true
    }
    if (key.name === 'down') {
      this.suggestions.selectedIndex = Math.min(this.suggestions.items.length - 1, this.suggestions.selectedIndex + 1)
      this._render()
      return true
    }
    if (key.name === 'tab') {
      this._acceptSuggestion()
      return true
    }
    if (key.name === 'return' && this.suggestions.type === 'command') {
      this._acceptSuggestion()
      return true
    }
    if (key.name === 'escape') {
      this._clearSuggestions()
      this._render()
      return true
    }
    return false
  }

  _acceptSuggestion() {
    const selected = this.suggestions.items[this.suggestions.selectedIndex]
    const trigger = this.suggestions.trigger
    if (!selected || !trigger) return

    const text = this.input.getText()
    const value = this.suggestions.type === 'file'
      ? `@${selected.displayPath || selected.relativePath}`
      : `/${selected.name}`
    const suffix = this.suggestions.type === 'command' ? ' ' : ''
    this.input.setText(text.slice(0, trigger.start) + value + suffix + text.slice(trigger.end))
    this._clearSuggestions()
    this._render()
  }

  _clearSuggestions() {
    this.suggestionSeq++
    this.suggestions = { visible: false, type: null, items: [], selectedIndex: 0, trigger: null }
  }

  _cursorOffset() {
    let offset = 0
    for (let i = 0; i < this.input.cursorRow; i++) offset += this.input.lines[i].length + 1
    return offset + this.input.cursorCol
  }

  _detectCommandTrigger(text, cursorPos) {
    const before = text.slice(0, cursorPos)
    const lineStart = Math.max(before.lastIndexOf('\n') + 1, 0)
    const line = before.slice(lineStart)
    if (!line.startsWith('/')) return null
    if (/\s/.test(line)) return null
    return { query: line.slice(1), start: lineStart, end: cursorPos }
  }

  _handleSlashCommand(text) {
    const parsed = this.slash.parse(text)
    if (!parsed?.found) {
      this.addMessage('system', parsed?.error || 'Unknown command', { kind: 'command' })
      return
    }
    this.emit('command', { command: parsed.command, args: parsed.args, meta: parsed.meta })
  }

  _render() {
    if (!this.started) return
    const stdout = process.stdout
    const width = Math.max(60, stdout.columns || 100)
    const height = Math.max(20, stdout.rows || 30)
    const frame = this.layout.render({ width, height })
    const patch = buildFramePatch(this._lastFrame, frame, {
      previousSize: this._lastFrameSize,
      nextSize: { width, height },
    })
    if (patch.output) stdout.write(patch.output)
    this._lastFrame = frame
    this._lastFrameSize = { width, height }
  }
}

export function buildFramePatch(previousFrame, nextFrame, { previousSize = null, nextSize = null } = {}) {
  const next = String(nextFrame || '')
  const sizeChanged = previousSize?.width !== nextSize?.width || previousSize?.height !== nextSize?.height
  if (previousFrame == null || sizeChanged) {
    return { output: '\x1b[2J\x1b[H' + next, full: true, changedLines: null }
  }

  const previousLines = String(previousFrame || '').split('\n')
  const nextLines = next.split('\n')
  const maxLines = Math.max(previousLines.length, nextLines.length)
  const chunks = []

  for (let i = 0; i < maxLines; i++) {
    const line = nextLines[i] || ''
    if ((previousLines[i] || '') === line) continue
    chunks.push(`\x1b[${i + 1};1H\x1b[2K${line}`)
  }

  return { output: chunks.join(''), full: false, changedLines: chunks.length }
}

function inferToolName(message) {
  const text = String(message || '').trim()
  const using = text.match(/^Using\s+([^:]+)(?::|\s|$)/i)
  if (using) return using[1].trim()
  const done = text.match(/^Tool done:\s*(.+)$/i)
  if (done) return done[1].trim()
  return text.split(/\s+/)[0] || 'tool'
}

function compactPreview(value, max = 220) {
  if (value == null || value === '') return ''
  const text = typeof value === 'string' ? value : safeStringify(value)
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

function rawPreview(value, max = 12000) {
  if (value == null || value === '') return ''
  const text = typeof value === 'string' ? value : safeStringify(value)
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

function safeStringify(value) {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
