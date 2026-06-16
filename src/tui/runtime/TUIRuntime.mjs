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
import { TUIPluginRuntime } from './TUIPluginRuntime.mjs'
import { computeLineDiff, toHunks } from '../../utils/diff.mjs'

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
    noBuild: false,
    printProviders: false,
    printConfig: false,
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
    else if (arg === '--no-build') options.noBuild = true
    else if (arg === '--print-providers') options.printProviders = true
    else if (arg === '--print-config') options.printConfig = true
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
    '  --no-build              Do not auto-build dist/tui (fail if missing)',
    '  --print-config          Print effective config as JSON and exit',
    '  --print-providers       Print configured providers and exit',
    '  -h, --help              Display help for command',
  ].join('\n')
}

/**
 * Load `<cwd>/.env` into process.env. Existing process.env values win.
 * Returns the absolute path that was loaded, or false if no `.env` found.
 * The first call within a process logs a single banner line so users can
 * see that local secrets just landed in their session (S1 secret guard).
 */
const __envBannerSeen = new Set()
export function loadTUIEnv(cwd = process.cwd()) {
  const envPath = resolve(cwd, '.env')
  if (!existsSync(envPath)) return false
  let loaded = 0
  for (const line of readFileSync(envPath, 'utf-8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i > 0) {
      const key = t.slice(0, i).trim()
      const value = t.slice(i + 1).trim().replace(/^["']|["']$/g, '')
      if (value && !process.env[key]) {
        process.env[key] = value
        loaded++
      }
    }
  }
  if (loaded > 0 && !__envBannerSeen.has(envPath)) {
    __envBannerSeen.add(envPath)
    // Single-line, non-secret-leaking banner. Stays on stderr so it never
    // pollutes structured stdout consumers (--print-config / --print-providers).
    try { process.stderr.write(`[chovy] local secrets loaded from ${envPath} (${loaded} key(s))\n`) } catch {}
  }
  return envPath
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
  const managed = renderManagedToolResult(result)
  if (managed) return managed
  const content = result?.content?.[0]?.content || result?.content || result
  if (typeof content === 'string') return content.slice(0, 240)
  return JSON.stringify(content || {}).slice(0, 240)
}

/**
 * U1：为编辑类工具（FileEdit/FileWrite/NotebookEdit）渲染彩色 diff 文本。
 *
 * - FileEdit/NotebookEdit：input.old_string → input.new_string
 * - FileWrite：读取旧文件内容 vs input.content（旧文件不存在则纯新增）
 *
 * 返回预格式化的 diff 文本（每行 +/-/@@/空格 开头），由 styled.mjs 的 kind:'diff' 渲染上色。
 * 返回 null 表示无法构造 diff（非编辑工具或缺少输入），调用方应回退到 compactToolResult。
 *
 * 受 CHOVY_TUI_DIFF=0 关闭（回退旧文本渲染）。
 */
export function renderEditDiff(name, input, result) {
  if (process.env.CHOVY_TUI_DIFF === '0') return null
  if (!input || typeof input !== 'object') return null

  let oldText = null
  let newText = null
  let pathLabel = input.file_path || input.path || input.notebook_path || ''

  if (name === 'FileEdit' || name === 'NotebookEdit') {
    oldText = input.old_string != null ? String(input.old_string) : null
    newText = input.new_string != null ? String(input.new_string) : null
  } else if (name === 'FileWrite') {
    newText = input.content != null ? String(input.content) : null
    // 读旧文件内容（若存在）。result 里通常不带旧内容，从磁盘读最准。
    if (pathLabel) {
      try {
        oldText = readFileSync(pathLabel, 'utf-8')
      } catch {
        oldText = '' // 新建文件
      }
    }
  } else {
    return null
  }

  if (newText == null) return null

  const diff = computeLineDiff(oldText || '', newText)
  const hunks = toHunks(diff.changes, 3)

  const header = `${name}${pathLabel ? ` · ${pathLabel}` : ''}  (+${diff.added} -${diff.removed})`
  const body = hunks.map(h => {
    if (h.type === 'hunk-header') return h.text
    if (h.type === 'add') return `+${h.text}`
    if (h.type === 'remove') return `-${h.text}`
    return ` ${h.text}`
  }).join('\n')

  return `${header}\n${body}`
}

/**
 * U2：按工具类型结构化渲染工具结果（对标 Claude Code）。
 *
 * - Bash：命令框 + stdout/stderr 截断指示，而非裸 verbatim 灌屏。
 * - Grep/Glob：命中数 + 路径列表（超阈值折叠）。
 * - FileRead/NoteRead：文件头 + 行范围标签 + 首/尾预览。
 * - 其他工具：回退 compactToolResult。
 *
 * 返回 null 表示无专用渲染器，调用方回退 compactToolResult。
 * 受 CHOVY_TUI_RICH_RESULTS=0 关闭（回退旧文本渲染）。
 */
export function renderToolResult(name, input, result) {
  if (process.env.CHOVY_TUI_RICH_RESULTS === '0') return null
  if (!input || typeof input !== 'object') return null
  const managed = renderManagedToolResult(result, name)
  if (managed) return managed
  const text = extractResultText(result)
  if (text == null) return null

  if (name === 'Bash') {
    const cmd = String(input.command || '').trim()
    const cwd = input.cwd ? ` ${input.cwd}` : ''
    const lines = String(text).split('\n')
    const MAX_BASH_LINES = 40
    const shown = lines.slice(0, MAX_BASH_LINES)
    const truncated = lines.length - shown.length
    const head = `┌ bash${cwd}${cmd ? ` $ ${truncateOneLine(cmd, 80)}` : ''}`
    const body = shown.map(l => `│ ${truncateOneLine(l, 240)}`).join('\n')
    const foot = truncated > 0 ? `└ output truncated: ${truncated} more line(s) omitted` : '└ exit'
    return `${head}\n${body}\n${foot}`
  }

  if (name === 'Grep' || name === 'Glob') {
    const lines = String(text).split('\n').map(l => l.trim()).filter(Boolean)
    const count = lines.length
    const pattern = input.pattern ? ` /${input.pattern}/` : ''
    const path = input.path ? ` in ${input.path}` : ''
    if (count === 0) return `${name}${pattern}${path}\n0 matches`
    const MAX_PATHS = 25
    const shown = lines.slice(0, MAX_PATHS)
    const omitted = count - shown.length
    const parts = [`${name}${pattern}${path}\n${count} match${count === 1 ? '' : 'es'}:`]
    for (const l of shown) parts.push(`  ${truncateOneLine(stripRipgrepPrefix(l), 200)}`)
    if (omitted > 0) parts.push(`  … (+${omitted} more)`)
    return parts.join('\n')
  }

  if (name === 'FileRead' || name === 'NoteRead') {
    const filePath = input.file_path || input.notebook_path || input.path || ''
    const offset = Number(input.offset) > 0 ? Number(input.offset) : 1
    const limit = Number(input.limit) > 0 ? Number(input.limit) : null
    const rangeLabel = limit ? `L${offset}-L${offset + limit - 1}` : 'all'
    const lines = String(text).split('\n')
    const MAX_READ_LINES = 30
    const shown = lines.slice(0, MAX_READ_LINES)
    const omitted = lines.length - shown.length
    const parts = [`${name} · ${truncateOneLine(filePath, 120)} (${rangeLabel})`]
    for (let i = 0; i < shown.length; i++) parts.push(`  ${String(offset + i).padStart(4, ' ')}│ ${truncateOneLine(shown[i], 200)}`)
    if (omitted > 0) parts.push(`  … (+${omitted} more line(s))`)
    return parts.join('\n')
  }

  return null
}

function renderManagedToolResult(result, name = null) {
  const text = extractResultText(result)
  const metadata = result?.metadata || {}
  const persisted = !!metadata.persistedToolResult || (typeof text === 'string' && text.includes('[Large tool result persisted]'))
  const budgeted = !!metadata.truncatedByBatchBudget || (
    typeof text === 'string' &&
    (text.includes('[Tool result truncated by batch budget:') || text.includes('[Tool result omitted by batch budget:'))
  )
  if (!persisted && !budgeted) return null

  const toolName = name || metadata.toolName || extractManagedField(text, 'Tool') || 'Tool'
  const parts = [`${toolName} output managed`]

  if (persisted) {
    const path = metadata.displayPath || extractManagedPath(text)
    const original = metadata.originalChars || extractManagedNumber(text, 'Original chars')
    parts.push(`saved full output${path ? `: ${path}` : ''}`)
    if (original) parts.push(`original: ${original} chars`)
  }

  if (budgeted) {
    const budget = metadata.batchBudgetChars
    const batchOriginal = metadata.batchOriginalChars || metadata.originalChars || extractBudgetOriginalChars(text)
    parts.push(`transcript output was ${text?.includes('omitted by batch budget') ? 'omitted' : 'truncated'} by batch budget`)
    if (batchOriginal || budget) {
      parts.push(`budget: ${budget || 'unknown'} chars${batchOriginal ? `, original: ${batchOriginal} chars` : ''}`)
    }
  }

  const preview = extractManagedPreview(text)
  if (preview) {
    parts.push('', 'Preview:')
    parts.push(...preview.split('\n').slice(0, 12).map(line => truncateOneLine(line, 200)))
  }

  return parts.join('\n')
}

function extractResultText(result) {
  if (!result) return ''
  const c0 = result.content?.[0]?.content
  if (typeof c0 === 'string') return c0
  if (typeof result.content === 'string') return result.content
  if (typeof result.output === 'string') return result.output
  if (typeof result === 'string') return result
  return null
}

function extractManagedField(text, label) {
  if (typeof text !== 'string') return null
  const match = new RegExp(`^${label}:\\s*(.+)$`, 'm').exec(text)
  return match ? match[1].trim() : null
}

function extractManagedNumber(text, label) {
  const value = extractManagedField(text, label)
  if (!value) return null
  const match = /^(\d+)/.exec(value)
  return match ? Number(match[1]) : null
}

function extractManagedPath(text) {
  return extractManagedField(text, 'Full content path')
}

function extractManagedPreview(text) {
  if (typeof text !== 'string') return null
  const marker = '\nPreview:\n'
  const start = text.indexOf(marker)
  if (start < 0) return null
  const preview = text.slice(start + marker.length)
    .replace(/\n\[\.\.\.full tool result saved to .+\]\s*$/s, '')
    .trim()
  return preview || null
}

function extractBudgetOriginalChars(text) {
  if (typeof text !== 'string') return null
  const match = /batch budget: original (\d+) chars/.exec(text)
  return match ? Number(match[1]) : null
}

function truncateOneLine(line, max) {
  const s = String(line || '')
  if (s.length <= max) return s
  return s.slice(0, max - 1) + '…'
}

function stripRipgrepPrefix(line) {
  const text = String(line || '')
  const match = /^([A-Za-z]:[\\/][^:\n]+|\/[^:\n]+):(\d+)(?::(\d+))?:(.*)$/.exec(text)
  if (!match) return text

  const file = match[1].split(/[\\/]/).filter(Boolean).pop() || match[1]
  const column = match[3] ? `:${match[3]}` : ''
  return `${file}:${match[2]}${column}:${match[4]}`
}

export function runtimeSummary(engine) {
  if (!engine) return { tokens: 0, inputTokens: 0, outputTokens: 0, contextPercent: 0, costUSD: 0, compactCount: 0 }
  const stats = engine.getStats()
  const context = engine.getContextStatus()
  return {
    tokens: stats.totalInputTokens + stats.totalOutputTokens,
    inputTokens: stats.totalInputTokens || 0,
    outputTokens: stats.totalOutputTokens || 0,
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
  constructor({ cwd, config, args, app, resolved = null }) {
    this.cwd = cwd
    this.config = config
    this.args = args
    this.app = app
    this.baseTools = getAllTools()
    this.modeRegistry = getModeRegistry()
    this.currentMode = resolveWorkMode(args.mode || config.default_agent || 'build', this.modeRegistry)
    this.permissionMode = permissionModeFromString(args.permission || config.permissionMode || 'default')
    this.resolved = resolved || (args.model || config.model
      ? resolveProvider(args.model || config.model, config)
      : findConfiguredProvider(config))
    this.sessionBridge = null
    this.currentSession = null
    this.inputProcessor = new InputProcessor({ cwd })
    this.eventBus = getEventBus()
    this.mcpManager = getMCPManager()
    this.engine = null
    this.unsubscribers = []
    this.toolEventIds = new Map()
    this.controlServer = null
    this.pluginRuntime = new TUIPluginRuntime({
      cwd,
      configDir: config?.configDir || config?.config_dir || null,
    })
    this._closePromise = null
    this.closeErrors = []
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
      // D5：推理/思考块（GLM/Kimi/MiniMax 等 reasoning 模型）。流式累积，
      // thinking_stop 时沉淀为一条 kind:'thinking' 消息（dim 斜体，与正文区分）。
      case 'thinking_start':
        this.app.updateMetrics({ lastEvent: 'Thinking' })
        break
      case 'thinking_delta':
        this.app.appendThinkingDelta?.(event.data.text)
        break
      case 'thinking_stop':
        this.app.finishThinkingMessage?.()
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
      case 'tool_result': {
        const diffText = renderEditDiff(event.data.name, event.data.input, event.data.result)
        // U2：非编辑类工具尝试结构化渲染（Bash/Grep/Glob/Read），无专用渲染器则回退 compactToolResult。
        const richText = diffText ? null : renderToolResult(event.data.name, event.data.input, event.data.result)
        this.app.finishTool(`Tool done: ${event.data.name}`, {
          id: this._takeToolEventId(event.data),
          name: event.data.name,
          input: event.data.input,
          status: toolResultIsError(event.data.result) ? 'failed' : 'done',
          result: diffText || richText || compactToolResult(event.data.result),
        })
        if (diffText) {
          // U1：编辑类工具走彩色 diff 渲染（对标 Claude Code 的编辑 diff）。
          this.app.addMessage('system', diffText, { kind: 'diff' })
        } else if (richText) {
          // U2：结构化工具结果（Bash 框 / Grep 命中列表 / Read 行预览）。
          this.app.addMessage('system', richText, { kind: 'tool' })
        } else {
          this.app.addMessage('system', `${event.data.name}\n${compactToolResult(event.data.result)}`, { kind: 'tool' })
        }
        this.app.showThinking('Processing tool result')
        break
      }
      case 'token_estimate':
        this.app.updateMetrics({ tokens: event.data.tokens })
        break
      case 'token_warning':
        this.app.updateMetrics({ contextPercent: event.data.percent, lastEvent: `Context ${event.data.level}` })
        break
      case 'usage':
        this.app.updateMetrics({
          tokens: (event.data.inputTokens || 0) + (event.data.outputTokens || 0),
          inputTokens: event.data.inputTokens || 0,
          outputTokens: event.data.outputTokens || 0,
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
        // D3 修复：中断是用户意图，不是错误。只设置 cancelled 状态并返回终态信号；
        // 系统消息的渲染交由 _finishTerminalTurn（在助手消息沉淀之后，保证顺序正确）。
        this.app.markCancelled?.(`Turn cancelled: ${event.data?.reason || 'aborted'}`)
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
    // D3 修复：aborted 走 markCancelled（区分于真正的错误）。
    if (terminal.type === 'aborted') {
      this.app.markCancelled?.(terminal.message)
      this.app.addMessage('system', terminal.message, { kind: 'abort' })
      return
    }
    // context_blocked / max_turns_reached 仍是异常终态，走 markError。
    this.app.markError(terminal.message)
  }

  close() {
    if (this._closePromise) return this._closePromise
    this._closePromise = (async () => {
      const errors = []
      const record = (error) => { if (error) errors.push(error) }

      for (const unsubscribe of this.unsubscribers.splice(0)) {
        try { unsubscribe() } catch (error) { record(error) }
      }

      try { await this.controlServer?.close?.() } catch (error) { record(error) }
      this.controlServer = null

      try { this.persist() } catch (error) { record(error) }
      try { this.sessionBridge?.close?.() } catch (error) { record(error) }
      try { if (this.engine) await this.engine.close() } catch (error) { record(error) }
      try { this.pluginRuntime?.dispose?.() } catch (error) { record(error) }

      this.closeErrors = errors
      return { ok: errors.length === 0, errors }
    })()
    return this._closePromise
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
