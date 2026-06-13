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
import { ShellExecutor } from '../ShellExecutor.mjs'
import { getModeRegistry } from '../../modes/index.mjs'
import { getEventBus } from '../../bus/index.mjs'
import { PRODUCT_VERSION } from '../../version.mjs'
import { permissionModeFromString } from '../../permissions/PermissionMode.mjs'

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
    else if (arg === '--cwd') options.cwd = resolve(argv[++i])
    else if (!arg.startsWith('-')) options.cwd = resolve(arg)
  }
  return options
}

export function renderTUIEntrypointHelp(defaultCwd = process.cwd()) {
  return [
    'Usage: chovy-tui [options] [project]',
    '',
    'Start the Chovy Code full-screen terminal UI.',
    '',
    'Arguments:',
    '  project                  Working directory',
    '',
    'Options:',
    '  -m, --model <model>      Model or provider',
    '  -p, --permission <mode>  Permission mode',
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
    this.shell = new ShellExecutor(cwd)
    this.eventBus = getEventBus()
    this.engine = null
    this.unsubscribers = []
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
    const qe = new QueryEngine({
      tools: assembleToolPool({ baseTools: this.baseTools, mode: this.currentMode, permissionRules: this.config.permission }),
      cwd: this.cwd,
      model: this.resolved.model,
      providerKey: this.resolved.providerKey,
      provider: this.resolved.provider,
      runtimeConfig: this.config,
      workMode: this.currentMode,
      sessionId: this.currentSession.id,
      customSystemPrompt: this.config.prompt,
      permissionCtx: new PermissionContext(this.permissionMode, { permission: this.config.permission, cwd: this.cwd }),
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
      this.engine.tools = assembleToolPool({ baseTools: this.baseTools, mode: this.currentMode, permissionRules: this.config.permission })
      this.engine.workMode = this.currentMode
      this.engine._systemPrompt = null
    }
    this.updateRuntimeStatus()
    return mode
  }

  setPermissionMode(mode) {
    this.permissionMode = permissionModeFromString(mode)
    if (this.engine) {
      this.engine.permissionCtx = new PermissionContext(this.permissionMode, { permission: this.config.permission, cwd: this.cwd })
    }
    this.updateRuntimeStatus()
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
        this.app.startActivity(`Running shell: ${intent.command}`)
        const result = await this.shell.execute(intent.command)
        const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim() || `(exit code ${result.exitCode})`
        qe.messages.push({
          type: 'user',
          role: 'user',
          content: [{ type: 'text', text: `[Shell command]\n$ ${intent.command}\n\n${output}` }],
        })
        this.app.addMessage('assistant', this.shell.formatOutput(result) || '(no output)', { model: this.resolved.model })
        this.app.markSuccess(`Shell exit ${result.exitCode}`)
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

  _handleEngineEvent(event) {
    switch (event.type) {
      case 'user_message':
        this.app.updateMetrics({ lastEvent: 'Prompt accepted' })
        break
      case 'text_delta':
        this.app.appendAssistantDelta(event.data.text)
        break
      case 'tool_use_start':
        this.app.startTool(`Using ${event.data.name}`)
        this.app.updateMetrics({ lastTool: event.data.name })
        break
      case 'tools_start':
        this.app.startActivity(`Running ${event.data.count} tool(s)`)
        break
      case 'tool_result':
        this.app.finishTool(`Tool done: ${event.data.name}`)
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
    this.persist()
    this.sessionBridge?.close()
    if (this.engine) await this.engine.close()
  }
}
