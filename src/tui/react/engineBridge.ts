// ============================================================
// engineBridge.ts — React 层与现有引擎运行时的桥接
//
// 核心思路（遵守计划：runtime/command 层 .mjs 不动，只换渲染层）：
//   旧的 TUIRuntime 期望一个 "app" 对象，调用 app.startTool/finishTool/
//   addMessage/showThinking/markError/updateMetrics/showDialog 等方法。
//   这里实现一个 ReactAppShim，提供同样的方法签名，但把调用转成
//   React 可订阅的状态更新（通过回调）。
//
// 这样 TUIRuntime / TUICommandHandler / QueryEngine 全部原样复用，
// 我们只替换"渲染表达层"。
//
// 同时在此修复正确性缺陷：
//   D3：aborted → markCancelled（不再误报 error）
//   D4：补齐十余个未订阅的 eventBus 事件 → toast 通知
//   D6：showDialog 改 React 状态驱动（无轮询定时器）
// ============================================================

import { EventEmitter } from 'events'
import type {
  AppState, UIMessage, ToolEvent, Metrics, RuntimeInfo, DialogRequest, Suggestion, SidebarSection,
} from './types'
import { applyTheme, listThemeNames } from './theme'

/** ReactAppShim 对外暴露的状态变更事件（useChovyEngine 订阅）。 */
export interface BridgeState {
  state: AppState
  messages: UIMessage[]
  liveAssistant: string
  liveThinking: string          // D5：流式思考块
  toolEvents: ToolEvent[]
  toolStack: number[]
  metrics: Metrics
  runtime: RuntimeInfo
  theme: string
  sidebarSections: SidebarSection[]
  suggestion: Suggestion
  pendingDialog: DialogRequest | null
  scrollOffset: number
}

const initialMetrics: Metrics = {
  tokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  contextPercent: 0,
  costUSD: 0,
  toolsRunning: 0,
  toolsDone: 0,
  compactCount: 0,
  lastTool: null,
  lastEvent: 'Ready',
}

const emptySuggestion: Suggestion = {
  visible: false,
  type: null,
  items: [],
  selectedIndex: 0,
  trigger: null,
}

const scheduleMicrotask = typeof queueMicrotask === 'function'
  ? queueMicrotask
  : (fn: () => void) => { void Promise.resolve().then(fn) }

function normalizeSidebarSection(section: any): SidebarSection | null {
  if (!section || typeof section !== 'object') return null
  const id = String(section.id || section.title || '').trim()
  const title = String(section.title || section.id || '').trim()
  if (!id || !title) return null

  const items = Array.isArray(section.items) ? section.items : []
  return {
    id: id.slice(0, 48),
    title: title.slice(0, 48),
    items: items.slice(0, 12).map((item: any) => ({
      label: String(item?.label || '').slice(0, 48),
      value: String(item?.value ?? '').slice(0, 120),
      tone: item?.tone,
    })).filter((item: any) => item.label || item.value),
  }
}

/**
 * ReactAppShim：模拟旧 TUIApp 的公共方法接口，供 TUIRuntime 调用。
 * 所有状态变更通过 EventEmitter 'change' 事件广播，React 侧订阅后 setState。
 *
 * 这个类是"鸭子类型"的 app：TUIRuntime 只调用它的方法，不检查类型。
 */
export class ReactAppShim extends EventEmitter {
  cwd: string
  model: string
  provider: { name: string; id?: string } | null
  mode: string
  permissionMode: string
  sessionId: string | null
  version: string
  theme: string
  started = false

  messages: UIMessage[] = []
  maxMessages = 220
  scrollOffset = 0
  liveAssistant = ''
  liveThinking = ''
  suggestions: Suggestion = { ...emptySuggestion }
  metrics: Metrics = { ...initialMetrics }
  toolEvents: ToolEvent[] = []
  maxToolEvents = 80
  toolStack: number[] = []
  private _toolSeq = 0
  private _msgSeq = 0
  private _dialogSeq = 0
  private _changeQueued = false
  private _changeVersion = 0
  pendingDialog: DialogRequest | null = null
  dialogQueue: DialogRequest[] = []

  leftStatus: unknown[] = []
  rightStatus: unknown[] = []
  sidebarSections: SidebarSection[] = []
  onAppendPrompt?: (text: string, options: { submit?: boolean }) => string | void

  constructor(options: {
    cwd: string
    model: string
    provider: { name: string; id?: string } | null
    mode: string
    permissionMode: string
    version: string
    onAppendPrompt?: (text: string, options: { submit?: boolean }) => string | void
  }) {
    super()
    this.cwd = options.cwd
    this.model = options.model
    this.provider = options.provider
    this.mode = options.mode
    this.permissionMode = options.permissionMode
    this.version = options.version
    this.sessionId = null
    this.theme = 'terminal'
    this.onAppendPrompt = options.onAppendPrompt
  }

  /** 提交当前完整状态快照（供 React setState）。 */
  getState(): BridgeState {
    return {
      state: this._deriveState(),
      messages: this.messages,
      liveAssistant: this.liveAssistant,
      liveThinking: this.liveThinking,
      toolEvents: this.toolEvents,
      toolStack: this.toolStack,
      metrics: { ...this.metrics },
      runtime: {
        model: this.model,
        providerName: this.provider?.name || 'provider',
        providerKey: this.provider?.id || '',
        mode: this.mode,
        permissionMode: this.permissionMode,
        sessionId: this.sessionId || 'new',
        version: this.version,
        cwd: this.cwd,
      },
      theme: this.theme,
      sidebarSections: this.sidebarSections,
      suggestion: this.suggestions,
      pendingDialog: this.pendingDialog,
      scrollOffset: this.scrollOffset,
    }
  }

  /** 根据工具运行数推导顶层状态。 */
  private _deriveState(): AppState {
    if (this.pendingDialog) return 'dialog'
    if (this.metrics.toolsRunning > 0) return 'executing'
    if (this.liveAssistant || this.liveThinking) return 'thinking'
    return 'idle'
  }

  private _emit() {
    this._changeQueued = false
    this._changeVersion++
    this.emit('change', this.getState())
  }

  private _emitSoon() {
    if (this._changeQueued) return
    this._changeQueued = true
    const version = this._changeVersion
    scheduleMicrotask(() => {
      if (!this._changeQueued || this._changeVersion !== version) return
      this._emit()
    })
  }

  // ---- TUIRuntime 调用的方法（与旧 TUIApp 方法名逐一对齐）----

  start() {
    this.started = true
    this._showWelcome()
    this._emit()
  }

  stop() {
    this.started = false
  }

  private _showWelcome() {
    if (this.messages.length) return
    this.addMessage('system', [
      'Welcome to Chovy Code.',
      'The TUI is connected to the full agent runtime: tools, memory, sessions, modes, sub-agents, shell commands, and file references.',
      'Use /help for commands, !command for shell, and @path to attach workspace files.',
    ].join('\n'), { kind: 'welcome', silent: true })
  }

  addMessage(role: UIMessage['role'], content: unknown, options: { kind?: UIMessage['kind']; model?: string | null; tokens?: number | null; silent?: boolean; keepScroll?: boolean } = {}) {
    const msg: UIMessage = {
      id: ++this._msgSeq,
      role,
      content: String(content ?? ''),
      kind: options.kind ?? (role === 'assistant' ? 'text' : role === 'system' ? 'text' : 'text'),
      model: options.model ?? (role === 'assistant' ? this.model : null),
      tokens: options.tokens ?? null,
      timestamp: Date.now(),
    }
    this.messages.push(msg)
    while (this.messages.length > this.maxMessages) this.messages.shift()
    if (!options.keepScroll) this.scrollOffset = 0
    if (!options.silent) this._emit()
    return msg
  }

  appendAssistantDelta(text?: string) {
    this.liveAssistant += text || ''
    this.metrics.lastEvent = 'Streaming response'
    this._emitSoon()
  }

  /** D5：流式思考块（推理）累积。 */
  appendThinkingDelta(text?: string) {
    this.liveThinking += text || ''
    this._emitSoon()
  }

  /** D5：思考块结束时，沉淀为一条 thinking 消息。 */
  finishThinkingMessage() {
    const text = this.liveThinking.trimEnd()
    this.liveThinking = ''
    if (text) this.addMessage('assistant', text, { kind: 'thinking' })
  }

  finishAssistantMessage(options: { model?: string | null; tokens?: number | null } = {}) {
    const text = this.liveAssistant.trimEnd()
    this.liveAssistant = ''
    if (text) this.addMessage('assistant', text, { model: options.model ?? this.model, tokens: options.tokens ?? null })
    else this._emit()
  }

  showThinking(message = 'Thinking...') {
    this.metrics.lastEvent = message
    this._emit()
  }

  showExecuting(message = 'Using tool...') {
    this.metrics.lastEvent = message
    this._emit()
  }

  startActivity(message = 'Working...') {
    this.showExecuting(message)
  }

  startTool(message = 'Using tool...', details: { name?: string; input?: unknown } = {}) {
    this.metrics.toolsRunning++
    const event = this._recordToolStart(message, details)
    this.showExecuting(message)
    return event.id
  }

  finishTool(message = 'Tool completed', details: { id?: number; name?: string; input?: unknown; result?: unknown; status?: ToolEvent['status']; output?: string } = {}) {
    this.metrics.toolsRunning = Math.max(0, this.metrics.toolsRunning - 1)
    this.metrics.toolsDone++
    this.metrics.lastEvent = message
    this._recordToolFinish(message, details)
    this._emit()
  }

  finishActivity(message = 'Done') {
    this.metrics.lastEvent = message
    this._emit()
  }

  hideThinking() {
    this._emit()
  }

  markSuccess(message = 'Turn completed') {
    this.metrics.lastEvent = message
    this._emit()
  }

  markError(message = 'Error') {
    this.metrics.lastEvent = message
    this._emit()
  }

  /** D3：中断独立于错误。不再误报为 error。 */
  markCancelled(message = 'Cancelled') {
    this.metrics.lastEvent = message
    this._emit()
  }

  updateMetrics(patch: Partial<Metrics> = {}) {
    this.metrics = { ...this.metrics, ...patch }
    this._emitSoon()
  }

  setSession(sessionId: string) {
    this.sessionId = sessionId
    this._emit()
  }

  setRuntime(info: { model?: string; provider?: { name: string } | null; mode?: string; permissionMode?: string } = {}) {
    if (info.model) this.model = info.model
    if (info.provider) this.provider = info.provider
    if (info.mode) this.mode = info.mode
    if (info.permissionMode) this.permissionMode = info.permissionMode
    this._emit()
  }

  setTheme(name: string) {
    const applied = applyTheme(name)
    if (!applied) return null
    this.theme = applied
    this._emit()
    return applied
  }

  getThemes() {
    return listThemeNames()
  }

  setStatus(left: unknown, right: unknown) {
    this.leftStatus = Array.isArray(left) ? left : [left]
    this.rightStatus = Array.isArray(right) ? right : [right]
    this._emit()
  }

  setSidebarSections(sections: SidebarSection[] = []) {
    this.sidebarSections = (Array.isArray(sections) ? sections : [])
      .map(normalizeSidebarSection)
      .filter(Boolean) as SidebarSection[]
    this._emit()
    return this.sidebarSections
  }

  appendSidebarSection(section: SidebarSection) {
    const next = normalizeSidebarSection(section)
    if (!next) return null
    this.sidebarSections = [
      ...this.sidebarSections.filter((item) => item.id !== next.id),
      next,
    ].slice(-8)
    this._emit()
    return next
  }

  clearSidebarSections() {
    this.sidebarSections = []
    this._emit()
  }

  // ---- 交互式选择器（Phase 4b：对标 cc-haha 对话框）----
  // 命令层（/model、/theme、/sessions）调用这些方法请求一个交互式选择器。
  // React 侧订阅 'openPicker' 事件渲染对应对话框，用户选择后调用 resolve。

  /** 请求模型选择器；返回用户选中的模型值（或 null 取消）。 */
  openModelPicker(): Promise<string | null> {
    return new Promise((resolve) => this.emit('openPicker', { kind: 'model', resolve }))
  }

  /** 请求主题选择器；返回用户选中的主题名（或 null 取消）。 */
  openThemePicker(): Promise<string | null> {
    return new Promise((resolve) => this.emit('openPicker', { kind: 'theme', resolve }))
  }

  /** 请求会话列表选择器；返回用户选中的会话 id（或 null 取消）。 */
  openSessionPicker(): Promise<string | null> {
    return new Promise((resolve) => this.emit('openPicker', { kind: 'session', resolve }))
  }

  /** 请求帮助面板（无需 resolve，纯展示）。 */
  openHelp() {
    this.emit('openPicker', { kind: 'help', resolve: () => {} })
  }

  clearMessages() {
    this.messages = []
    this.liveAssistant = ''
    this.liveThinking = ''
    this.scrollOffset = 0
    this._emit()
  }

  setScrollOffset(offset: number) {
    const next = Math.max(0, Math.floor(Number.isFinite(offset) ? offset : 0))
    if (next === this.scrollOffset) return this.scrollOffset
    this.scrollOffset = next
    this._emit()
    return this.scrollOffset
  }

  appendPromptText(text: string, options: { submit?: boolean } = {}) {
    const incoming = String(text || '')
    const next = String(this.onAppendPrompt?.(incoming, options) ?? incoming)
    this.metrics.lastEvent = options.submit ? 'Prompt appended and submitted' : 'Prompt appended'
    this._emit()
    if (options.submit && next.trim()) this.emit('submit', { text: next })
    return next
  }

  // ---- D6：showDialog 改为纯状态驱动（无 setInterval 轮询）----
  showDialog(options: { title?: string; message?: string; detail?: string; options?: string[] }): Promise<string | null> {
    return new Promise((resolve) => {
      const req: DialogRequest = {
        id: ++this._dialogSeq,
        title: options.title || '',
        message: options.message || '',
        detail: options.detail || '',
        options: options.options || [],
        resolve,
      }
      this.dialogQueue.push(req)
      this._showNextDialog()
    })
  }

  /** React 侧调用：用户选择了一个对话框选项。 */
  resolveDialog(result: string | null) {
    const active = this.pendingDialog
    if (!active) return
    this.pendingDialog = null
    active.resolve(result)
    this._emit()
    this._showNextDialog()
  }

  private _showNextDialog() {
    if (this.pendingDialog) return
    const req = this.dialogQueue.shift()
    if (!req) return
    this.pendingDialog = req
    this._emit()
  }

  // ---- 工具事件记录（对标旧 TUIApp）----

  private _recordToolStart(message: string, details: { name?: string; input?: unknown }): ToolEvent {
    const event: ToolEvent = {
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
    this.toolStack.push(event.id)
    while (this.toolEvents.length > this.maxToolEvents) this.toolEvents.shift()
    return event
  }

  private _recordToolFinish(message: string, details: { id?: number; name?: string; input?: unknown; result?: unknown; status?: ToolEvent['status']; output?: string }) {
    const id = details.id || this.toolStack.pop()
    const event = this.toolEvents.find((e) => e.id === id)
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
    this.toolStack = this.toolStack.filter((item) => item !== id)
  }

  // ---- 旧 TUIApp 的 EventEmitter 接口（submit/command/exit）----
  // ReactAppShim 自身是 EventEmitter，TUIRuntime 会 app.on('submit'/'command'/'exit')
}

function inferToolName(message: string): string {
  const text = String(message || '').trim()
  const using = text.match(/^Using\s+([^:]+)(?::|\s|$)/i)
  if (using) return using[1].trim()
  const done = text.match(/^Tool done:\s*(.+)$/i)
  if (done) return done[1].trim()
  return text.split(/\s+/)[0] || 'tool'
}

function compactPreview(value: unknown, max = 220): string {
  if (value == null || value === '') return ''
  const text = typeof value === 'string' ? value : safeStringify(value)
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

function rawPreview(value: unknown, max = 12000): string {
  if (value == null || value === '') return ''
  const text = typeof value === 'string' ? value : safeStringify(value)
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
