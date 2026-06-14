// ============================================================
// TUI runtime wiring: provider/session/engine/input/events
// ============================================================

import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { QueryEngine } from '../../query/QueryEngine.mjs'
import { assembleToolPool, getAllTools } from '../../tools/index.mjs'
import { PROVIDERS, resolveProvider, findConfiguredProvider } from '../../services/providers.mjs'
import { PermissionContext } from '../../services/permission.mjs'
import { InputProcessor } from '../../input/index.mjs'
import { SessionRuntimeBridge } from '../../session/SessionRuntimeBridge.mjs'
import { getModeRegistry } from '../../modes/index.mjs'
import { getEventBus } from '../../bus/index.mjs'
import { getMCPManager } from '../../mcp/MCPManager.mjs'
import { PRODUCT_VERSION } from '../../version.mjs'
import { permissionModeFromString } from '../../permissions/PermissionMode.mjs'
import { TUIControlServer } from './TUIControlServer.mjs'

export const TUI_VERSION = PRODUCT_VERSION

export function parseTUIArgs(argv) {
  const options = {
    cwd: process.cwd(),
    help: false,
    continueLast: false,
    sessionId: null,
    fork: false,
    mode: 'build',
    permission: null,
    model: null,
    port: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--continue' || arg === '-c') options.continueLast = true
    else if (arg === '--fork') options.fork = true
    else if (arg === '--session' || arg === '-s') options.sessionId = argv[++i]
    else if (arg === '--mode') options.mode = argv[++i]
    else if (arg === '--model' || arg === '-m') options.model = argv[++i]
    else if (arg === '--permission' || arg === '-p') options.permission = argv[++i]
    else if (arg === '--port') options.port = Number(argv[++i])
    else if (arg === '--cwd') options.cwd = resolve(argv[++i])
    else if (!arg.startsWith('-')) options.cwd = resolve(arg)
  }
  return options
}

export function renderTUIEntrypointHelp(defaultCwd = process.cwd()) {
  return [
    'Usage: chovy [options] [project]',
    '',
    'Start the Chovy Code full-screen terminal UI.',
    '',
    'Arguments:',
    '  project                  Working directory',
    '',
    'Options:',
    '  -m, --model <model>      Model or provider',
    '  -p, --permission <mode>  Permission mode',
    '  --port <port>            Start localhost TUI control server for editor prompt append',
    '  --mode <mode>            Work mode: build, plan, or compose',
    `  --cwd <dir>             Working directory (default: ${defaultCwd})`,
    '  -c, --continue          Continue latest session for the working directory',
    '  -s, --session <id>      Resume a specific session',
    '  --fork                  Fork the resumed session before continuing',
    '  -h, --help              Display help for command',
  ].join('\n')
}

export function loadTUIEnv(cwd = process.cwd()) {
  const envPath = resolve(cwd, '.env')
  if (!existsSync(envPath)) return false
  for (const line of readFileSync(envPath, 'utf-8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i > 0) {
      const key = t.slice(0, i).trim()
      const value = t.slice(i + 1).trim().replace(/^["']|["']$/g, '')
      if (value && !process.env[key]) process.env[key] = value
    }
  }
  return true
}

export function resolveWorkMode(modeName = 'build', registry = getModeRegistry()) {
  const mode = registry.get(modeName)
  return mode ? mode.name : 'build'
}

export function messageText(message) {
  return (message?.content || [])
    .filter(block => block.type === 'text')
    .map(block => block.text || '')
    .join('')
}

export function compactToolResult(result) {
  const content = result?.content?.[0]?.content || result?.content || result
  if (typeof content === 'string') return content.slice(0, 240)
  return JSON.stringify(content || {}).slice(0, 240)
}

export function runtimeSummary(engine) {
  if (!engine) return { tokens: 0, contextPercent: 0, costUSD: 0, compactCount: 0 }
  const stats = engine.getStats()
  const context = engine.getContextStatus()
  return {
    tokens: stats.totalInputTokens + stats.totalOutputTokens,
    contextPercent: context.percent || 0,
    costUSD: stats.totalCostUSD || 0,
    compactCount: context.compactCount || 0,
  }
}

export function providerSetupMessage() {
  return Object.entries(PROVIDERS)
    .map(([key, provider]) => `  ${key.padEnd(16)} ${provider.apiKeyEnv}`)
    .join('\n')
}

export class TUIRuntime {
  constructor({ cwd, config, args, app }) {
    this.cwd = cwd
    this.config = config
    this.args = args
    this.app = app
    this.baseTools = getAllTools()
    this.modeRegistry = getModeRegistry()
    this.currentMode = resolveWorkMode(args.mode || config.default_agent || 'build', this.modeRegistry)
    this.permissionMode = permissionModeFromString(args.permission || config.permissionMode || 'default')
    this.resolved = args.model || config.model
      ? resolveProvider(args.model || config.model, config)
      : findConfiguredProvider(config)
    this.sessionBridge = null
    this.currentSession = null
    this.inputProcessor = new InputProcessor({ cwd })
    this.eventBus = getEventBus()
    this.mcpManager = getMCPManager()
    this.engine = null
    this.unsubscribers = []
    this.toolEventIds = new Map()
    this.controlServer = null
  }

  hasProvider() {
    return !!this.resolved
  }

  startSession() {
    this.sessionBridge = new SessionRuntimeBridge({ cwd: this.cwd })
    this.currentSession = this.sessionBridge.start({
      continueLast: this.args.continueLast,
      sessionId: this.args.sessionId,
      fork: this.args.fork,
      title: `${this.resolved.provider.name} TUI Session`,
    })
    return this.currentSession
  }

  createEngine() {
    this._loadMCPConfig()
    const qe = new QueryEngine({
      tools: this._assembleRuntimeTools(),
      cwd: this.cwd,
      model: this.resolved.model,
      providerKey: this.resolved.providerKey,
      provider: this.resolved.provider,
      runtimeConfig: this.config,
      workMode: this.currentMode,
      sessionId: this.currentSession.id,
      customSystemPrompt: this.config.prompt,
      permissionCtx: this.createPermissionContext(),
    })

    const restored = this.sessionBridge.loadMessages(this.currentSession.id)
    if (restored.compactSummary) qe.compactSummary = restored.compactSummary
    if (restored.messages.length) {
      qe.messages.push(...restored.messages)
      for (const message of restored.messages) {
        const text = messageText(message)
        if (text) this.app.addMessage(message.role, text, { model: this.resolved.model, silent: true })
      }
    }
    this.app.updateMetrics(runtimeSummary(qe))
    return qe
  }

  _loadMCPConfig() {
    if (this._mcpConfigLoaded) return
    this._mcpConfigLoaded = true
    if (this.config?.mcp) this.mcpManager.loadConfigSync(this.config.mcp)
  }

  _assembleRuntimeTools() {
    const mcpTools = this.mcpManager.getAllTools()
    return assembleToolPool({
      baseTools: [...this.baseTools, ...mcpTools],
      mode: this.currentMode,
      permissionRules: this.config.permission,
    })
  }

  refreshTools() {
    this._loadMCPConfig()
    if (this.engine) this.engine.tools = this._assembleRuntimeTools()
    return this.engine?.tools || this._assembleRuntimeTools()
  }

  getEngine() {
    if (!this.engine) this.engine = this.createEngine()
    return this.engine
  }

  persist() {
    if (!this.engine) return false
    return this.sessionBridge.saveMessages(this.engine.messages, this.currentSession.id, {
      compactSummary: this.engine.compactSummary,
      model: this.resolved.model,
    })
  }

  updateRuntimeStatus() {
    this.app.setRuntime({
      model: this.resolved.model,
      provider: this.resolved.provider,
      mode: this.currentMode,
      permissionMode: this.permissionMode,
    })
    this.app.setSession(this.currentSession.id)
    this.app.setStatus([
      `${this.resolved.provider.name} / ${this.resolved.model}`,
      `mode:${this.currentMode}`,
      `perm:${this.permissionMode}`,
    ], [this.cwd])
  }

  async startControlServer() {
    const port = this.args.port ?? this.config?.server?.port
    if (port === null || port === undefined) return null
    if (this.controlServer) return this.controlServer
    const host = this.config?.server?.hostname || '127.0.0.1'
    const ServerClass = this.createControlServer || TUIControlServer
    this.controlServer = new ServerClass({
      port,
      host,
      appInfo: {
        version: TUI_VERSION,
        sessionId: this.currentSession?.id,
        cwd: this.cwd,
      },
      onAppendPrompt: async (text, options) => this.appendPromptText(text, options),
    })
    await this.controlServer.start()
    const message = `TUI control server: ${this.controlServer.url || `http://${host}:${port}`}`
    if (this.app?.started) this.app.addMessage?.('system', message, { kind: 'settings' })
    else this.app?.updateMetrics?.({ lastEvent: message })
    return this.controlServer
  }

  async appendPromptText(text, options = {}) {
    if (!this.app?.appendPromptText) throw new Error('TUI prompt input is not available')
    return { text: this.app.appendPromptText(text, options) }
  }

  setModel(modelName) {
    this.resolved = resolveProvider(modelName, this.config)
    this.engine = null
    this.updateRuntimeStatus()
    return this.resolved
  }

  setMode(modeName) {
    const mode = this.modeRegistry.get(modeName)
    if (!mode) return null
    this.currentMode = mode.name
    if (this.engine) {
      this.engine.tools = this._assembleRuntimeTools()
      this.engine.workMode = this.currentMode
      this.engine._systemPrompt = null
    }
    this.updateRuntimeStatus()
    return mode
  }

  setPermissionMode(mode) {
    this.permissionMode = permissionModeFromString(mode)
    if (this.engine) {
      this.engine.permissionCtx = this.createPermissionContext()
    }
    this.updateRuntimeStatus()
  }

  updatePermissionConfig(permissionConfig = {}) {
    this.config.permission = permissionConfig
    if (this.engine) {
      this.engine.permissionCtx.loadPermissionConfig(permissionConfig)
      this.engine.tools = this._assembleRuntimeTools()
    }
    this.updateRuntimeStatus()
  }

  createPermissionContext() {
    return new PermissionContext(this.permissionMode, {
      permission: this.config.permission,
      cwd: this.cwd,
      confirmPermission: (request) => this.confirmPermission(request),
    })
  }

  async confirmPermission({ tool, input, decision }) {
    const result = await this.app.showDialog({
      title: `Permission required: ${tool?.name || 'tool'}`,
      message: renderPermissionPrompt(tool, input, decision),
      detail: renderPermissionDetail(tool, input, decision),
      options: ['Allow once', 'Allow session', 'Deny'],
    })
    if (result === 'Allow once') return { action: 'allow' }
    if (result === 'Allow session') return { action: 'allow_session' }
    return { action: 'deny', message: decision?.message || 'Permission denied' }
  }

  newSession() {
    this.persist()
    this.currentSession = this.sessionBridge.start({ title: `${this.resolved.provider.name} TUI Session` })
    this.sessionBridge.session = this.currentSession
    if (this.engine) this.engine.clear()
    this.app.clearMessages()
    this.app.setSession(this.currentSession.id)
    this.updateRuntimeStatus()
    return this.currentSession
  }

  resumeSession(sessionId, { latest = false } = {}) {
    this.persist()
    const target = latest ? this.sessionBridge.manager.getLatestSession() : this.sessionBridge.manager.getSession(sessionId)
    if (!target) return null
    this.currentSession = target
    this.sessionBridge.session = target
    this.engine = null
    this.app.clearMessages()
    this.getEngine()
    this.updateRuntimeStatus()
    return target
  }

  subscribeRuntimeEvents() {
    this.unsubscribers = [
      this.eventBus.subscribe('coordinator:worker:start', data => {
        this.app.startTool(`Worker ${data.actorId || data.agentType || 'agent'} started`)
        this.app.addMessage('system', `${data.agentType || 'worker'} started${data.description ? ': ' + data.description : ''}`, { kind: 'worker' })
      }),
      this.eventBus.subscribe('coordinator:worker:end', data => {
        this.app.finishTool(`Worker ${data.actorId || 'done'}`)
        this.app.addMessage('system', `Worker done${data.toolCalls ? `, tools: ${data.toolCalls}` : ''}`, { kind: 'worker' })
      }),
      this.eventBus.subscribe('coordinator:worker:error', data => {
        this.app.markError(`Worker failed: ${data.error || 'unknown error'}`)
        this.app.addMessage('system', data.error || 'Worker failed', { kind: 'worker' })
      }),
      this.eventBus.subscribe('checkpoint:saved', data => this.app.updateMetrics({ lastEvent: `Checkpoint saved (${data.reason})` })),
      this.eventBus.subscribe('dream:auto:start', () => this.app.updateMetrics({ lastEvent: 'Auto dream started' })),
      this.eventBus.subscribe('distill:auto:start', () => this.app.updateMetrics({ lastEvent: 'Auto distill started' })),
    ]
    return this.unsubscribers
  }

  async handleSubmit(text) {
    const qe = this.getEngine()
    this.app.showThinking('Processing prompt')
    try {
      const intent = await this.inputProcessor.parse(text)
      if (intent.type === 'shell') {
        await this._handleShellIntent(qe, intent.command)
        this.persist()
        this.app.updateMetrics(runtimeSummary(qe))
        return
      }

      const prompt = intent.type === 'prompt' ? intent.content : text
      let terminal = null
      for await (const event of qe.submitMessage(prompt)) {
        terminal = this._handleEngineEvent(event) || terminal
      }

      this.app.finishAssistantMessage({
        model: this.resolved.model,
        tokens: qe.stats.totalInputTokens + qe.stats.totalOutputTokens,
      })
      if (terminal) this._finishTerminalTurn(terminal)
      else this.app.markSuccess('Turn completed')
      this.persist()
      this.app.updateMetrics(runtimeSummary(qe))
    } catch (err) {
      this.app.finishAssistantMessage({ model: this.resolved.model })
      this.app.markError(err.message)
      this.app.addMessage('assistant', `Error: ${err.message}`, { model: this.resolved.model, kind: 'error' })
    }
  }

  async _handleShellIntent(qe, command) {
    const bash = qe.tools.find(tool => tool.name === 'Bash')
    if (!bash) throw new Error('Bash tool is not available in the current mode')

    const input = { command }
    const toolEventId = this.app.startTool(`Using Bash: ${command}`, { name: 'Bash', input })

    const permission = await qe.permissionCtx.check(bash, input)
    if (!permission.allowed) {
      const message = permission.message || permission.reason || 'Permission denied'
      qe.messages.push({
        type: 'user',
        role: 'user',
        content: [{ type: 'text', text: `[Shell command denied]\n$ ${command}\n\n${message}` }],
      })
      this.app.finishTool('Bash denied', { id: toolEventId, name: 'Bash', status: 'denied', output: message })
      this.app.markError(message)
      this.app.addMessage('system', `Bash denied\n${message}`, { kind: 'tool' })
      return
    }

    let result
    try {
      result = await bash.call(input, {
        cwd: this.cwd,
        signal: qe._abortController?.signal,
        model: this.resolved.model,
        providerKey: this.resolved.providerKey,
        provider: this.resolved.provider,
        messages: qe.messages,
        sessionId: this.currentSession?.id,
        runtimeConfig: this.config,
        permissionCtx: qe.permissionCtx,
      })
    } catch (err) {
      const message = `Shell execution error: ${err.message}`
      qe.messages.push({
        type: 'user',
        role: 'user',
        content: [{ type: 'text', text: `[Shell command failed]\n$ ${command}\n\n${message}` }],
      })
      this.app.finishTool('Bash failed', { id: toolEventId, name: 'Bash', status: 'failed', output: message })
      this.app.markError(message)
      this.app.addMessage('assistant', message, { model: this.resolved.model, kind: 'error' })
      return
    }
    const output = result?.output || '(no output)'

    qe.messages.push({
      type: 'user',
      role: 'user',
      content: [{ type: 'text', text: `[Shell command]\n$ ${command}\n\n${output}` }],
    })
    this.app.finishTool(`Bash ${result?.isError ? 'failed' : 'completed'}`, {
      id: toolEventId,
      name: 'Bash',
      status: result?.isError ? 'failed' : 'done',
      result: output,
    })
    this.app.addMessage('assistant', output, { model: this.resolved.model, kind: result?.isError ? 'error' : 'tool' })
    if (result?.isError) this.app.markError(result.metadata?.exitCode === undefined ? 'Shell command failed' : `Shell exit ${result.metadata.exitCode}`)
    else this.app.markSuccess(result.metadata?.exitCode === undefined ? 'Shell completed' : `Shell exit ${result.metadata.exitCode}`)
  }

  _handleEngineEvent(event) {
    switch (event.type) {
      case 'user_message':
        this.app.updateMetrics({ lastEvent: 'Prompt accepted' })
        break
      case 'text_delta':
        this.app.appendAssistantDelta(event.data.text)
        break
      case 'tool_use_start':
        this._rememberToolEvent(event.data, this.app.startTool(`Using ${event.data.name}`, {
          name: event.data.name,
          input: event.data.input,
        }))
        this.app.updateMetrics({ lastTool: event.data.name })
        break
      case 'tools_start':
        this.app.startActivity(`Running ${event.data.count} tool(s)`)
        break
      case 'tool_result':
        this.app.finishTool(`Tool done: ${event.data.name}`, {
          id: this._takeToolEventId(event.data),
          name: event.data.name,
          input: event.data.input,
          status: toolResultIsError(event.data.result) ? 'failed' : 'done',
          result: compactToolResult(event.data.result),
        })
        this.app.addMessage('system', `${event.data.name}\n${compactToolResult(event.data.result)}`, { kind: 'tool' })
        this.app.showThinking('Processing tool result')
        break
      case 'token_estimate':
        this.app.updateMetrics({ tokens: event.data.tokens })
        break
      case 'token_warning':
        this.app.updateMetrics({ contextPercent: event.data.percent, lastEvent: `Context ${event.data.level}` })
        break
      case 'usage':
        this.app.updateMetrics({
          tokens: (event.data.inputTokens || 0) + (event.data.outputTokens || 0),
          costUSD: event.data.totalCostUSD || this.app.metrics.costUSD,
        })
        break
      case 'compact_start':
        this.app.startActivity(`Compacting context: ${event.data.reason}`)
        break
      case 'compact_end':
        this.app.updateMetrics({ compactCount: event.data.compactCount, lastEvent: `Compacted, freed ${event.data.freed} tokens` })
        break
      case 'compact_failed':
        this.app.updateMetrics({ lastEvent: 'Compaction failed, continuing' })
        break
      case 'goal_continue':
        this.app.showThinking(`Goal continuing: ${event.data.reason}`)
        break
      case 'turn_complete':
        this.app.updateMetrics({ lastEvent: `Turn step complete: ${event.data.reason}` })
        break
      case 'context_blocked':
        this.app.markError(event.data.message)
        this.app.addMessage('system', event.data.message, { kind: 'context' })
        return { type: 'context_blocked', message: event.data.message }
      case 'aborted':
        return { type: 'aborted', message: `Turn cancelled: ${event.data?.reason || 'aborted'}` }
      case 'max_turns_reached':
        this.app.markError(`Max turns reached: ${event.data.maxTurns}`)
        return { type: 'max_turns_reached', message: `Max turns reached: ${event.data.maxTurns}` }
    }
    return null
  }

  _rememberToolEvent(data = {}, eventId) {
    if (!eventId) return
    if (!this.toolEventIds) this.toolEventIds = new Map()
    const key = toolEventKey(data)
    if (key) this.toolEventIds.set(key, eventId)
  }

  _takeToolEventId(data = {}) {
    if (!this.toolEventIds) this.toolEventIds = new Map()
    const key = toolEventKey(data)
    if (key && this.toolEventIds.has(key)) {
      const eventId = this.toolEventIds.get(key)
      this.toolEventIds.delete(key)
      return eventId
    }
    if (data.name && this.toolEventIds.has(data.name)) {
      const eventId = this.toolEventIds.get(data.name)
      this.toolEventIds.delete(data.name)
      return eventId
    }
    return null
  }

  _finishTerminalTurn(terminal) {
    if (terminal.type === 'aborted') {
      this.app.markError(terminal.message)
      this.app.addMessage('system', terminal.message, { kind: 'abort' })
      return
    }
    this.app.markError(terminal.message)
  }

  async close() {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    await this.controlServer?.close?.()
    this.controlServer = null
    this.persist()
    this.sessionBridge?.close()
    if (this.engine) await this.engine.close()
  }
}

function toolEventKey(data = {}) {
  return data.id || data.tool_use_id || data.toolUseId || data.name || null
}

function toolResultIsError(result) {
  return !!result?.content?.[0]?.is_error
}

export function renderPermissionPrompt(tool, input, decision) {
  const lines = []
  if (decision?.message) lines.push(decision.message)
  lines.push(`Tool: ${tool?.name || 'tool'}`)
  if (decision?.reason) lines.push(`Reason: ${decision.reason}`)
  lines.push(...renderPermissionInputSummary(tool?.name, input))
  const suggestions = formatPermissionSuggestions(decision?.suggestions)
  if (suggestions) lines.push(`Suggested rules: ${suggestions}`)
  return lines.join('\n')
}

export function renderPermissionDetail(tool, input = {}, decision = {}) {
  const lines = []
  lines.push(decision?.message || 'Permission confirmation requested')
  lines.push(`Tool: ${tool?.name || 'tool'}`)
  if (decision?.reason) lines.push(`Reason: ${decision.reason}`)
  lines.push(...renderPermissionInputSummary(tool?.name, input))

  const suggestions = formatPermissionSuggestions(decision?.suggestions)
  if (suggestions) lines.push(`Suggested rules: ${suggestions}`)

  const fullInput = prettyJson(input, 10000)
  if (fullInput) lines.push('', 'Full input:', fullInput)

  if (tool?.name === 'FileEdit') {
    lines.push('', 'Old text:', boundedBlock(input.old_string, 5000))
    lines.push('', 'New text:', boundedBlock(input.new_string, 5000))
  } else if (tool?.name === 'FileWrite') {
    lines.push('', 'Content:', boundedBlock(input.content, 7000))
  } else if (tool?.name === 'NotebookEdit') {
    lines.push('', 'New source:', boundedBlock(input.new_source, 7000))
  }

  return lines.join('\n')
}

function renderPermissionInputSummary(toolName, input = {}) {
  switch (toolName) {
    case 'Bash':
      return [`Command: ${compactString(input.command || '', 300)}`]
    case 'FileWrite': {
      const content = String(input.content ?? '')
      return [
        `Path: ${input.file_path || input.path || ''}`,
        'Operation: write file',
        `Size: ${Buffer.byteLength(content, 'utf-8')} bytes, ${countLines(content)} line(s)`,
        `Preview: ${compactString(firstContentLine(content), 180)}`,
      ].filter(line => !line.endsWith(': '))
    }
    case 'FileEdit': {
      const oldText = String(input.old_string ?? '')
      const newText = String(input.new_string ?? '')
      return [
        `Path: ${input.file_path || input.path || ''}`,
        `Operation: replace ${input.replace_all ? 'all matches' : 'one match'}`,
        `Old: ${Buffer.byteLength(oldText, 'utf-8')} bytes, ${countLines(oldText)} line(s)`,
        `New: ${Buffer.byteLength(newText, 'utf-8')} bytes, ${countLines(newText)} line(s)`,
        `Old preview: ${compactString(firstContentLine(oldText), 160)}`,
        `New preview: ${compactString(firstContentLine(newText), 160)}`,
      ].filter(line => !line.endsWith(': '))
    }
    case 'NotebookEdit': {
      const source = String(input.new_source ?? '')
      return [
        `Path: ${input.notebook_path || input.file_path || input.path || ''}`,
        `Operation: ${input.edit_mode || 'replace'} cell ${input.cell_number ?? 0}`,
        `Cell type: ${input.cell_type || 'unchanged'}`,
        `Source: ${Buffer.byteLength(source, 'utf-8')} bytes, ${countLines(source)} line(s)`,
        `Preview: ${compactString(firstContentLine(source), 180)}`,
      ].filter(line => !line.endsWith(': '))
    }
    default: {
      const path = input?.file_path || input?.path || input?.notebook_path
      const lines = path ? [`Path: ${path}`] : []
      const preview = compactJson(input, 360)
      if (preview) lines.push(`Input: ${preview}`)
      return lines
    }
  }
}

function formatPermissionSuggestions(suggestions = []) {
  if (!Array.isArray(suggestions) || suggestions.length === 0) return ''
  return suggestions.slice(0, 3).map(suggestion => {
    if (typeof suggestion === 'string') return suggestion
    const rules = Array.isArray(suggestion?.rules) ? suggestion.rules : []
    const renderedRules = rules.map(rule => `${rule.toolName || 'tool'} ${rule.ruleContent || '*'}`).join('; ')
    const behavior = suggestion?.behavior ? `${suggestion.behavior}: ` : ''
    return `${behavior}${renderedRules || compactJson(suggestion, 120)}`
  }).filter(Boolean).join(', ')
}

function compactString(value, max = 180) {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  if (!text) return '(empty)'
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

function firstContentLine(value) {
  return String(value || '').split(/\r?\n/).find(line => line.trim()) || ''
}

function countLines(value) {
  const text = String(value ?? '')
  if (!text) return 0
  return text.split(/\r?\n/).length
}

function compactJson(value, max = 360) {
  if (value == null) return ''
  let text
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    text = String(value)
  }
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

function prettyJson(value, max = 10000) {
  if (value == null) return ''
  let text
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  } catch {
    text = String(value)
  }
  return boundedBlock(text, max)
}

function boundedBlock(value, max = 5000) {
  const text = String(value ?? '')
  if (!text) return '(empty)'
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}
