// ============================================================
// Chovy Code 椋庢牸 REPL 鈥?浣跨敤 QueryEngine
// ============================================================

import { createInterface } from 'readline'
import { existsSync } from 'fs'
import { readFile, mkdir, stat } from 'fs/promises'
import { dirname, extname, join, relative, resolve } from 'path'
import { c, box, cursor, color, getTerminalWidth } from '../utils/ansi.mjs'
import { copyToClipboard } from '../utils/clipboard.mjs'
import { renderToolUse, renderToolResult, renderHeader } from '../utils/render.mjs'
import { selectList, confirm } from '../utils/selector.mjs'
import { QueryEngine } from '../query/QueryEngine.mjs'
import { PROVIDERS, resolveProvider } from './providers.mjs'
import { recallMemories } from '../memory/MemoryRecall.mjs'
import { createLLMClient } from './llmClient.mjs'
import { compose, createAgentImplementer } from '../compose/Compose.mjs'
import { DreamManager } from '../dream/DreamManager.mjs'
import { DistillManager } from '../distill/DistillManager.mjs'
import { InputProcessor } from '../input/index.mjs'
import { SessionRuntimeBridge } from '../session/SessionRuntimeBridge.mjs'
import { ShellExecutor } from '../tui/ShellExecutor.mjs'
import { assembleToolPool } from '../tools/index.mjs'
import { getModeRegistry } from '../modes/index.mjs'
import { BUILTIN_COMMANDS, listCommandsByCategory, normalizeCommandName } from '../tui/CommandCatalog.mjs'
import { getEventBus } from '../bus/index.mjs'
import { runGitDiff } from '../git/safeDiff.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { listEditableTurns } from '../query/turns.mjs'
import { checkPathSafety } from '../permissions/filesystem.mjs'
import { getActiveAgents } from '../agents/loadAgentsDir.mjs'
import { SkillRegistry } from '../skills/SkillRegistry.mjs'
import { PluginRegistry } from '../plugins/Plugin.mjs'
import { Worktree } from '../worktree/Worktree.mjs'
import { getMCPManager } from '../mcp/MCPManager.mjs'
import { applyTheme, listThemes } from '../tui/core/styled.mjs'
import { VoiceInput } from '../voice/Voice.mjs'
import { FileWatcher } from '../watcher/FileWatcher.mjs'
import {
  parseActorCommand,
  parseCheckpointCommand,
  parseCoordinatorCommand,
  parseLspCommand,
  parseMcpCommand,
  parseNoteCommand,
  parsePermissionCommand,
  parseSkillCommand,
  parseTaskCommand,
  parseVoiceCommand,
  parseWatchCommand,
  parseWorkflowCommand,
  parseWorktreeCommand,
  applyPermissionRuleConfig,
  deletePermissionRuleConfig,
  loadJsonConfig,
  permissionConfigPath,
  renderPermissionRules,
  renderMcpStatus,
  renderWatchChanges,
  renderWatchFiles,
  renderWatchStatus,
  renderWorktrees,
} from '../tui/commands/TUICommandHandler.mjs'

export function renderWorkerEvent(type, data = {}) {
  const label = data.actorId || data.agentType || 'worker'
  if (type === 'start') return `${c.gray('[worker]')} ${c.cyan(label)} ${c.gray('started')} ${data.description ? c.gray('- ' + data.description) : ''}`
  if (type === 'error') return `${c.gray('[worker]')} ${c.red(label)} ${c.gray(`failed${data.error ? ': ' + data.error : ''}`)}`
  if (type === 'cancelled') return `${c.gray('[worker]')} ${c.yellow(label)} ${c.gray(`cancelled${data.error ? ': ' + data.error : ''}`)}`
  return `${c.gray('[worker]')} ${c.green(label)} ${c.gray('done')} ${data.toolCalls ? c.gray(` tools:${data.toolCalls}`) : ''}`
}

export function renderEngineStatusEvent(event) {
  const data = event?.data || {}
  switch (event?.type) {
    case 'context_blocked':
      return c.red(`Context blocked: ${data.message || 'context limit reached'}`)
    case 'compact_failed':
      return c.yellow('Context compaction failed; continuing with the current transcript')
    case 'token_warning':
      return c.yellow(`Context ${data.level || 'warning'}: ${data.percent ?? '?'}%`)
    case 'aborted':
      return c.yellow(`Turn cancelled: ${data.reason || 'aborted'}`)
    case 'max_turns_reached':
      return c.red(`Max turns reached: ${data.maxTurns}`)
    case 'goal_continue':
      return c.gray(`Continuing goal: ${data.reason || 'next turn requested'}`)
    default:
      return null
  }
}

export { listEditableTurns }

function contentBlocks(message) {
  return Array.isArray(message?.content) ? message.content : []
}

export class REPL {
  constructor(options) {
    this.modeRegistry = getModeRegistry()
    this.baseTools = options.baseTools || options.tools || []
    this.currentMode = options.mode || 'build'
    this.engine = new QueryEngine({
      tools: options.tools || assembleToolPool({ baseTools: this.baseTools, mode: this.currentMode }),
      cwd: options.cwd || process.cwd(),
      model: options.model,
      providerKey: options.providerKey,
      provider: options.provider,
      workMode: this.currentMode,
      maxTokens: options.maxTokens || 8192,
      permissionCtx: options.permissionCtx,
      // 5 灞?prompt
      overrideSystemPrompt: options.overrideSystemPrompt,
      coordinatorPrompt: options.coordinatorPrompt,
      agentPrompt: options.agentPrompt,
      customSystemPrompt: options.customSystemPrompt,
      appendSystemPrompt: options.appendSystemPrompt,
      scratchpadDir: options.scratchpadDir,
      runtimeConfig: options.runtimeConfig,
    })

    this.cwd = options.cwd || process.cwd()
    this.sessionBridge = options.sessionBridge || new SessionRuntimeBridge({ cwd: this.cwd })
    this.sessionOptions = options.sessionOptions || {}
    this.currentSession = null
    this.inputProcessor = new InputProcessor({ cwd: this.cwd })
    this.shell = new ShellExecutor(this.cwd)
    this.currentConv = null
    this.rl = null
    this.spinnerInterval = null
    this.spinnerFrame = 0
    this.isRunning = false
    this.inputHistory = []
    this.sessionId = `session_${Date.now().toString(36)}`
    this.lastAgentResponse = ''
    this.planMode = this.currentMode === 'plan'
    this.theme = 'terminal'
    this.vimMode = false
    this.eventBus = getEventBus()
    this.mcpManager = options.mcpManager || getMCPManager()
    this.workerUnsubscribers = []
    this.selectList = options.selectList || selectList
    this.confirm = options.confirm || confirm
  }

  async start() {
    this.currentSession = this.sessionBridge.start({
      ...this.sessionOptions,
      title: `${this.engine.provider.name} Session`,
    })
    this.sessionId = this.currentSession.id
    this.engine.sessionId = this.currentSession.id
    const restored = this.sessionBridge.loadMessages(this.currentSession.id)
    if (restored.compactSummary) this.engine.compactSummary = restored.compactSummary
    if (restored.messages.length) this.engine.messages.push(...restored.messages)
    this.currentConv = { id: this.currentSession.id, title: this.currentSession.title, messages: this.engine.getMessages() }
    process.stdout.write(renderHeader(this.engine.provider.name, this.engine.model))
    if (restored.messages.length) console.log(c.gray(`\nResumed session ${this.currentSession.id} (${restored.messages.length} messages)\n`))
    this.subscribeWorkerStatus()

    this.rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: '',
      historySize: 200,
    })

    this.rl.on('line', (line) => this.handleLine(line))
    this.rl.on('close', () => this.handleClose())
    this.rl.on('SIGINT', () => this.handleSigint())

    this.commands = this.buildCommands()
    this.showPrompt()
  }

  showPrompt() {
    const mode = this.currentMode === 'plan'
      ? c.yellow('plan')
      : this.currentMode === 'compose'
        ? c.magenta('compose')
        : c.cyan('you')
    process.stdout.write(`${mode}${c.gray('> ')}`)
  }

  applyMode(modeName) {
    const mode = this.modeRegistry.get(modeName)
    if (!mode) return false
    this.currentMode = mode.name
    this.planMode = mode.name === 'plan'
    this.engine.tools = assembleToolPool({ baseTools: this.baseTools, mode: mode.name })
    this.engine.workMode = mode.name
    this.engine._systemPrompt = null
    return true
  }

  async handleLine(line) {
    const input = line.trim()
    if (!input) { this.showPrompt(); return }
    this.inputHistory.push(input)

    if (input.startsWith('/')) {
      const { command, rawCommand, args } = this.parseSlashCommand(input)
      const handler = this.commands[command]
      if (handler) {
        await handler(args, rawCommand)
      } else {
        const matches = Object.keys(this.commands).filter(c => c.startsWith(command))
        if (matches.length === 1) await this.commands[matches[0]](args, rawCommand)
        else if (matches.length > 1) console.log(c.red(`\nMultiple: ${matches.map(m => '/' + m).join(', ')}`))
        else console.log(c.red(`\nUnknown: /${rawCommand}`))
      }
      this.showPrompt()
      return
    }

    const intent = await this.inputProcessor.parse(line)
    if (intent.type === 'shell') {
      await this.runShell(intent.command)
      this.showPrompt()
      return
    }

    const promptInput = intent.type === 'prompt' ? intent.content : input
    const prompt = this.planMode
      ? (Array.isArray(promptInput)
          ? [{ type: 'text', text: '[PLAN MODE] Analyze only, do not implement:\n' }, ...promptInput]
          : `[PLAN MODE] Analyze only, do not implement:\n${promptInput}`)
      : promptInput
    await this.runAgent(prompt)
    this.showPrompt()
  }

  async runAgent(input) {
    this.isRunning = true
    const turnStart = Date.now()
    this.lastAgentResponse = ''

    process.stdout.write(c.green('\n'))
    this.startSpinner()

    try {
      for await (const event of this.engine.submitMessage(input)) {
        this.stopSpinner()

        switch (event.type) {
          case 'text_delta':
            process.stdout.write(event.data.text)
            this.lastAgentResponse += event.data.text
            break
          case 'tool_use_start':
            process.stdout.write(`\n${renderToolUse(event.data.name, event.data.input, 'running')}\n`)
            break
          case 'tool_result': {
            const isError = event.data.result.content?.[0]?.is_error || false
            const output = event.data.result.content?.[0]?.content || ''
            process.stdout.write(renderToolResult(output, isError) + '\n')
            break
          }
          case 'tools_start':
            this.startSpinner()
            break
          case 'turn_complete':
            break
          case 'compact_start':
            process.stdout.write(`\n${c.gray('[compact] Compacting...')}\n`)
            this.startSpinner()
            break
          case 'compact_end':
            this.stopSpinner()
            break
          case 'compact_failed':
          case 'context_blocked':
          case 'token_warning':
          case 'aborted':
          case 'max_turns_reached':
          case 'goal_continue': {
            const status = renderEngineStatusEvent(event)
            if (status) process.stdout.write(`\n${status}\n`)
            break
          }
          case 'token_estimate':
            break
          case 'usage':
            break
        }
      }
    } catch (err) {
      this.stopSpinner()
      console.log(c.red(`\nError: ${err.message}`))
    }

    this.stopSpinner()
    this.isRunning = false

    // Token 鎽樿
    const dur = ((Date.now() - turnStart) / 1000).toFixed(1)
    const stats = this.engine.getStats()
    const ctx = this.engine.getTokenUsage()
    process.stdout.write('\n')
    process.stdout.write(renderTokenSummary({
      inputTokens: stats.totalInputTokens,
      outputTokens: stats.totalOutputTokens,
      cacheRead: stats.totalCacheReadTokens,
      toolCalls: this.engine.messages.filter(m => m.type === 'assistant').flatMap(m => m.content.filter(b => b.type === 'tool_use')).length,
      duration: dur,
      contextUsed: ctx.percent,
    }))
    process.stdout.write('\n\n')
    await this.persistSession()
  }

  async runShell(command) {
    if (!command) { console.log(c.gray('\nUsage: !<command>\n')); return }
    console.log(c.yellow(`\n$ ${command}`))
    const result = await this.shell.execute(command)
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim() || `(exit code ${result.exitCode})`
    console.log(this.shell.formatOutput(result) || c.gray('  (no output)'))
    this.engine.messages.push({
      type: 'user',
      role: 'user',
      content: [{ type: 'text', text: `[Shell command]\n$ ${command}\n\n${output}` }],
    })
    await this.persistSession()
  }

  async persistSession() {
    if (!this.currentSession) return
    this.sessionBridge.saveMessages(this.engine.messages, this.currentSession.id, {
      compactSummary: this.engine.compactSummary,
      model: this.engine.model,
    })
  }

  subscribeWorkerStatus() {
    if (this.workerUnsubscribers.length) return
    const show = (type) => (data) => {
      this.stopSpinner()
      process.stdout.write('\n' + renderWorkerEvent(type, data) + '\n')
      if (this.isRunning) this.startSpinner()
    }
    this.workerUnsubscribers = [
      this.eventBus.subscribe('coordinator:worker:start', show('start')),
      this.eventBus.subscribe('coordinator:worker:end', show('end')),
      this.eventBus.subscribe('coordinator:worker:error', show('error')),
      this.eventBus.subscribe('coordinator:worker:cancelled', show('cancelled')),
    ]
  }

  startSpinner() {
    if (this.spinnerInterval) return
    this.spinnerFrame = 0
    process.stdout.write(cursor.hide)
    this.spinnerInterval = setInterval(() => {
      const f = box.spinner[this.spinnerFrame % box.spinner.length]
      process.stdout.write(`\r${cursor.clearLine}${color.yellow}${f}${color.reset} ${c.gray('Thinking...')}`)
      this.spinnerFrame++
    }, 80)
  }

  stopSpinner() {
    if (this.spinnerInterval) {
      clearInterval(this.spinnerInterval)
      this.spinnerInterval = null
      process.stdout.write(`\r${cursor.clearLine}${cursor.show}`)
    }
  }

  handleSigint() {
    if (this.isRunning) {
      this.engine.abort()
      this.stopSpinner()
      process.stdout.write(c.yellow('\n\n[interrupted]\n\n'))
    } else {
      process.stdout.write('\n')
    }
    this.showPrompt()
  }

  async handleClose() {
    this.stopSpinner()
    for (const unsubscribe of this.workerUnsubscribers) unsubscribe()
    this.workerUnsubscribers = []
    await this.persistSession()
    this.sessionBridge.close()
    console.log(c.gray('\nGoodbye!\n'))
    process.exit(0)
  }

  // ================================================================
  // 鍛戒护娉ㄥ唽
  // ================================================================
  buildCommands() {
    const commands = {}
    for (const command of BUILTIN_COMMANDS) {
      const handler = async (args, rawCommand) => {
        if (rawCommand === 'resume') return this.cmdResume(args)
        if (rawCommand === 'continue') return this.cmdContinue()
        if (rawCommand === 'models') return this.cmdProviders(args)
        const fn = this[command.method]
        if (typeof fn !== 'function') {
          console.log(c.red(`\nCommand not implemented: /${command.name}\n`))
          return
        }
        return fn.call(this, args)
      }
      commands[command.name] = handler
      for (const alias of command.aliases || []) commands[normalizeCommandName(alias)] = handler
    }
    return commands
  }

  parseSlashCommand(input) {
    const body = String(input || '').slice(1).trimStart()
    const spaceIdx = body.indexOf(' ')
    const rawCommand = normalizeCommandName(spaceIdx > 0 ? body.slice(0, spaceIdx) : body)
    const args = spaceIdx > 0 ? body.slice(spaceIdx + 1).trim() : ''
    return { command: rawCommand, rawCommand, args }
  }

  // ================================================================
  // 鍛戒护瀹炵幇
  // ================================================================

  cmdHelp() {
    const lines = ['', c.yellow(c.bold('  Commands')), '']
    for (const [category, commands] of listCommandsByCategory()) {
      lines.push(`  ${c.bold(c.cyan(category))}`)
      for (const command of commands) {
        const usage = command.usage || '/' + command.name
        const aliases = command.aliases?.length ? c.gray(` (${command.aliases.map(a => '/' + a).join(', ')})`) : ''
        const keybind = command.keybind ? c.gray(`  ${command.keybind}`) : ''
        lines.push(`    ${c.cyan(usage.padEnd(26))}${command.description}${aliases}${keybind}`)
      }
      lines.push('')
    }
    lines.push(c.gray('  Keys: Ctrl+C interrupt  Ctrl+L clear  Ctrl+X then key for leader shortcuts'))
    lines.push('')
    console.log(lines.join('\n'))
  }

  async cmdClear() {
    this.engine.clear()
    this.currentConv = this.currentSession
      ? { id: this.currentSession.id, title: this.currentSession.title, messages: [] }
      : null
    await this.persistSession()
    console.log(c.green('\n[ok] Cleared\n'))
  }

  async cmdNew() {
    await this.persistSession()
    this.currentSession = this.sessionBridge.start({ title: `${this.engine.provider.name} Session` })
    this.sessionId = this.currentSession.id
    this.engine.sessionId = this.currentSession.id
    this.engine.clear()
    this.currentConv = { id: this.currentSession.id, title: this.currentSession.title, messages: [] }
    console.log(c.green(`\n[ok] New session: ${this.currentSession.id}\n`))
  }

  async cmdCompact(instr) {
    const u = this.engine.getTokenUsage()
    console.log(c.gray(`\n[compact] Compacting (${fmtTk(u.used)}, ${u.percent}%)...`))
    const before = u.used
    await this.engine._autoCompact(this.engine.getMessages())
    const after = this.engine.getTokenUsage()
    await this.persistSession()
    console.log(c.green(`  [ok] ${fmtTk(before)} -> ${fmtTk(after.used)} (${after.percent}%)\n`))
  }

  async cmdGoal(args) {
    const text = String(args || '').trim()
    if (text === 'off' || text === 'clear' || text === 'stop') {
      this.engine.clearGoal()
      await this.persistSession()
      console.log(c.green('\n[ok] Goal cleared\n'))
      return
    }

    if (!text) {
      const goal = this.engine.getGoal()
      if (!goal) {
        console.log(c.gray('\nNo active goal.\nUsage: /goal <condition>\n       /goal off\n'))
        return
      }
      console.log(c.yellow('\nActive goal: ') + goal.condition)
      console.log(c.gray(`Auto-continue reactions: ${goal.react || 0}`))
      console.log(c.gray('Use /goal off to clear.\n'))
      return
    }

    this.engine.setGoal(text)
    await this.persistSession()
    console.log(c.green(`\n[ok] Goal set: ${text}\n`))
  }

  cmdHistory() {
    const msgs = this.engine.messages
    if (!msgs.length && !this.engine.compactSummary) { console.log(c.gray('\nEmpty\n')); return }
    console.log(c.yellow('\nHistory:'))
    if (this.engine.compactSummary) console.log(`  ${c.gray('[summary] Previous conversation compacted')}`)
    const turns = listEditableTurns(msgs, 80)
    const byIndex = new Map(turns.map(turn => [turn.idx, turn]))
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i]
      const turn = byIndex.get(i)
      if (turn) {
        console.log(`  ${c.cyan(`[${turn.num}]`)} You: ${turn.text}`)
      } else if (m.type === 'assistant') {
        const blocks = contentBlocks(m)
        const txt = blocks.filter(b => b.type === 'text').map(b => b.text).join('').replace(/\n/g, ' ').slice(0, 80)
        const tools = blocks.filter(b => b.type === 'tool_use')
        console.log(`  ${c.green('  ->')} ${txt}${tools.length ? c.gray(` [${tools.map(t=>t.name)}]`) : ''}`)
      }
    }
    console.log()
  }

  async cmdDelete() {
    const msgs = this.engine.messages
    if (!msgs.length) { console.log(c.gray('\nEmpty\n')); return }
    const turns = listEditableTurns(msgs, 50)
    if (!turns.length) { console.log(c.gray('\nNo editable turns\n')); return }
    const sel = await this.selectList(turns.map(t => `Turn ${t.num}: ${t.text}`), {
      title: 'Select to delete (Up/Down Space Enter)', multiSelect: true, maxVisible: Math.min(turns.length, 15),
    })
    if (!sel?.length) { console.log(c.gray('\nCancelled\n')); return }
    const ok = await this.confirm(`Delete turn ${sel.map(i => turns[i].num).join(', ')}?`)
    if (!ok) { console.log(c.gray('\nCancelled\n')); return }
    let d = 0
    for (const i of sel.sort((a,b) => b-a)) { if (this.engine.deleteTurn(turns[i].num)) d++ }
    if (d > 0) await this.persistSession()
    console.log(c.green(`\n[ok] Deleted ${d}\n`))
  }

  async cmdModel(name) {
    if (!name) {
      console.log(c.yellow(`\nModel: ${c.cyan(this.engine.model)}`))
      console.log(c.gray(`Provider: ${this.engine.provider.name}`))
      console.log(c.gray('\n  /model <name> (e.g. /model deepseek, /model mimo)\n'))
      return
    }
    const r = resolveProvider(name)
    if (!process.env[r.provider.apiKeyEnv]) { console.log(c.red(`\nMissing ${r.provider.apiKeyEnv}\n`)); return }
    this.engine.provider = r.provider
    this.engine.model = r.model
    this.engine.providerKey = r.providerKey
    console.log(c.green(`\n[ok] ${r.provider.name} / ${r.model}\n`))
  }

  cmdProvider() {
    const u = this.engine.getTokenUsage()
    console.log(c.yellow('\nProvider:'))
    console.log(`  ${c.gray('Name:')}    ${this.engine.provider.name}`)
    console.log(`  ${c.gray('Model:')}   ${c.cyan(this.engine.model)}`)
    console.log(`  ${c.gray('URL:')}     ${this.engine.provider.baseUrl}`)
    console.log(`  ${c.gray('Context:')} ${fmtTk(u.used)} / ${fmtTk(u.limit)} (${u.percent}%)`)
    console.log()
  }

  cmdProviders() {
    console.log(c.yellow('\nProviders:'))
    for (const [k, p] of Object.entries(PROVIDERS)) {
      const h = !!process.env[p.apiKeyEnv]
      console.log(`  ${h ? c.green('[ok]') : c.red('[missing]')} ${c.cyan(k.padEnd(16))} ${p.name.padEnd(18)} ${c.gray(`ctx:${fmtTk(p.contextWindow||120000)}`)}`)
    }
    console.log()
  }

  cmdStatus() {
    const s = this.engine.getStats()
    const u = this.engine.getTokenUsage()
    // sessionId 形如 'session_<base36 timestamp>'；原代码用 Date.parse 解析 base36 字符串会得到 NaN。
    // 正确做法是 parseInt(base36)。对非标准 sessionId 做容错（NaN → 0 → 显示 0.0）。
    const tsPart = String(this.sessionId || '').replace(/^session_/, '')
    const startedAt = parseInt(tsPart, 36)
    const durMs = Number.isFinite(startedAt) ? (Date.now() - startedAt) : 0
    const dur = (Math.max(0, durMs) / 60000).toFixed(1)
    console.log(c.yellow('\nStatus:'))
    console.log(`  ${c.gray('Provider:')} ${this.engine.provider.name} / ${this.engine.model}`)
    console.log(`  ${c.gray('Context:')}  ${fmtTk(u.used)} / ${fmtTk(u.limit)} (${u.percent}%)`)
    console.log(`  ${c.gray('Turns:')}    ${s.turnCount}`)
    console.log(`  ${c.gray('Tokens:')}   ${fmtTk(s.totalInputTokens + s.totalOutputTokens)}`)
    console.log(`  ${c.gray('Mode:')}     ${this.currentMode} (${this.engine.tools.length} tools)`)
    console.log(`  ${c.gray('Plan:')}     ${this.planMode ? 'ON' : 'off'}`)
    console.log()
  }

  cmdTools() {
    const tools = [...(this.engine.tools || [])].sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || a.name.localeCompare(b.name))
    console.log(c.yellow(`\nActive tools: ${tools.length}`))
    console.log(`  ${c.gray('Mode:')}       ${this.currentMode}`)
    console.log(`  ${c.gray('Permission:')} ${this.engine.permissionCtx?.mode || 'default'}`)
    console.log()
    for (const tool of tools) {
      const readonly = tool.isReadOnly?.({}) ? 'read' : 'write'
      const category = tool.category || 'other'
      const hint = tool.searchHint ? c.gray(' - ' + tool.searchHint) : ''
      console.log(`  ${c.cyan(tool.name.padEnd(18))} ${c.gray(category.padEnd(7))} ${readonly}${hint}`)
    }
    console.log()
  }

  cmdContext() {
    const u = this.engine.getTokenUsage()
    const w = 40
    const f = Math.round(u.percent / 100 * w)
    const bar = '#'.repeat(f) + '-'.repeat(w - f)
    const bc = u.percent > 80 ? color.red : u.percent > 50 ? color.yellow : color.green
    console.log(c.yellow('\nContext:'))
    console.log(`  ${bc}${bar}${color.reset} ${u.percent}%`)
    console.log(`  ${c.gray('Used:')}     ${fmtTk(u.used)}`)
    console.log(`  ${c.gray('Limit:')}    ${fmtTk(u.limit)}`)
    console.log(`  ${c.gray('Messages:')} ${this.engine.messages.length}`)
    console.log()
  }

  cmdCost() {
    const s = this.engine.getStats()
    const t = s.totalInputTokens + s.totalOutputTokens
    console.log(c.yellow('\nTokens:'))
    console.log(`  ${c.gray('Input:')}  ${fmtTk(s.totalInputTokens)}`)
    console.log(`  ${c.gray('Output:')} ${fmtTk(s.totalOutputTokens)}`)
    console.log(`  ${c.gray('Cache:')}  ${fmtTk(s.totalCacheReadTokens)}`)
    console.log(`  ${c.gray('Total:')}  ${fmtTk(t)}`)
    console.log(`  ${c.gray('Turns:')}  ${s.turnCount}`)
    console.log()
  }

  async cmdSave() {
    if (this.currentSession) {
      await this.persistSession()
      console.log(c.green('\n[ok] Saved\n'))
    }
  }

  async cmdExport(path) {
    const msgs = this.engine.getMessages()
    if (!msgs.length) { console.log(c.gray('\nEmpty\n')); return }
    const lines = ['# Export', '', `- Model: ${this.engine.model}`, `- Date: ${new Date().toISOString()}`, '', '---', '']
    let n = 0
    for (const m of msgs) {
      if (m.type === 'user' && m.content?.[0]?.type === 'text') {
        n++; lines.push(`## Turn ${n}`, '', '**You:**', '', m.content[0].text, '')
      } else if (m.type === 'assistant') {
        lines.push('**Agent:**', '')
        for (const b of m.content.filter(b => b.type === 'text')) lines.push(b.text, '')
        for (const b of m.content.filter(b => b.type === 'tool_use')) lines.push(`\`${b.name}\``, '```json', JSON.stringify(b.input, null, 2), '```', '')
      }
    }
    const out = path ? resolve(this.cwd, path) : resolve(this.cwd, `export-${Date.now()}.md`)
    if (!checkPathSafety(out, this.cwd).safe) {
      throw new Error(`Export path must stay within the workspace: ${out}`)
    }
    await atomicWriteFile(out, lines.join('\n'), 'utf-8')
    console.log(c.green(`\n[ok] Exported: ${out}\n`))
  }

  async cmdRename(name) {
    if (!name) { console.log(c.gray('\nUsage: /rename <name>\n')); return }
    if (this.currentSession) {
      this.currentSession = this.sessionBridge.rename(name, this.currentSession.id)
      this.currentConv = { id: this.currentSession.id, title: this.currentSession.title, messages: this.engine.getMessages() }
      console.log(c.green(`\n[ok] ${name}\n`))
    }
  }

  cmdSessions() {
    const sessions = this.sessionBridge.list(50)
    if (!sessions.length) { console.log(c.gray('\nNo saved\n')); return }
    console.log(c.yellow('\nSessions:'))
    for (const session of sessions) {
      console.log(`  ${c.cyan(session.id)}  ${session.title}  ${c.gray(new Date(session.time.updated).toLocaleString())}`)
    }
    console.log()
  }

  async switchToSession(session) {
    await this.persistSession()
    this.currentSession = session
    this.sessionBridge.session = session
    this.sessionId = session.id
    this.engine.sessionId = session.id
    this.currentConv = { id: session.id, title: session.title, messages: [] }
    this.engine.clear()
    const restored = this.sessionBridge.loadMessages(session.id)
    this.engine.compactSummary = restored.compactSummary || null
    this.engine.messages.push(...restored.messages)
    this.currentConv.messages = this.engine.getMessages()
    console.log(c.green(`\n[ok] ${session.title}\n`))
  }

  async cmdResume(sessionId) {
    if (sessionId) {
      const session = this.sessionBridge.manager.getSession(sessionId.trim())
      if (!session) { console.log(c.red(`\nSession not found: ${sessionId}\n`)); return }
      await this.switchToSession(session)
      return
    }

    const sessions = this.sessionBridge.list(50)
    if (!sessions.length) { console.log(c.gray('\nNo saved\n')); return }
    const sel = await selectList(sessions.map(s => `${s.title} (${new Date(s.time.updated).toLocaleString()})`), { title: 'Resume' })
    if (!sel) return
    await this.switchToSession(sessions[sel[0]])
  }

  async cmdContinue() {
    const session = this.sessionBridge.manager.getLatestSession()
    if (!session) { console.log(c.gray('\nNo session to continue\n')); return }
    await this.switchToSession(session)
  }

  async cmdCopy() {
    if (!this.lastAgentResponse) { console.log(c.gray('\nNothing\n')); return }
    if (copyToClipboard(this.lastAgentResponse)) console.log(c.green('\n[ok] Copied\n'))
    else console.log(c.gray('\nClipboard error\n'))
  }

  async cmdDiff(path) {
    try {
      const result = await runGitDiff(this.cwd, path)
      if (result.isError) { console.log(c.gray(`\n${result.stderr || 'Not a git repo'}\n`)); return }
      const d = result.stdout
      if (!d.trim()) { console.log(c.gray('\nClean\n')); return }
      console.log(c.yellow('\nDiff:'))
      for (const l of d.split('\n').slice(0, 60)) {
        if (l.startsWith('+')) console.log(c.green(l))
        else if (l.startsWith('-')) console.log(c.red(l))
        else if (l.startsWith('@@')) console.log(c.cyan(l))
        else console.log(c.gray(l))
      }
      console.log()
    } catch { console.log(c.gray('\nNot a git repo\n')) }
  }

  cmdPlan(arg) {
    if (arg === 'off') { this.cmdMode('build'); return }
    this.cmdMode(this.currentMode === 'plan' ? 'build' : 'plan')
  }

  cmdThink(arg) {
    if (!arg) { console.log(c.yellow(`\nThinking: ${c.gray(this.engine.customSystemPrompt || '(none)')}`)); console.log(c.gray('  /think <text>  /think off\n')); return }
    if (arg === 'off') { this.engine.customSystemPrompt = undefined; this.engine._systemPrompt = null; console.log(c.green('\n[ok] Cleared\n')); return }
    this.engine.customSystemPrompt = arg
    this.engine._systemPrompt = null // 寮哄埗閲嶅缓
    console.log(c.green(`\n[ok] ${arg}\n`))
  }

  cmdMode(arg) {
    const name = (arg || '').trim()
    if (!name) {
      console.log(c.yellow(`\nMode: ${c.cyan(this.currentMode)}`))
      for (const mode of this.modeRegistry.listPrimary()) {
        const marker = mode.name === this.currentMode ? '*' : ' '
        console.log(`  ${marker} ${c.cyan(mode.name.padEnd(8))} ${mode.description}`)
      }
      console.log(c.gray(`\n  Tools: ${this.engine.tools.length}\n`))
      return
    }
    if (!this.applyMode(name)) {
      console.log(c.red(`\nUnknown mode: ${name}\n`))
      return
    }
    console.log(c.green(`\nMode: ${this.currentMode} (${this.engine.tools.length} tools)\n`))
  }

  async cmdReview(path) {
    console.log(c.yellow(`\nReviewing: ${path || '.'}\n`))
    await this.runAgent(`Review git changes in ${path || '.'}. List files, changes, issues. Be concise.`)
  }

  async cmdBranch() {
    if (!this.currentSession) {
      console.log(c.gray('\nNo active session\n'))
      return
    }
    await this.persistSession()
    const fork = this.sessionBridge.manager.forkSession(this.currentSession.id)
    if (!fork) {
      console.log(c.gray('\nUnable to branch current session\n'))
      return
    }
    this.currentSession = fork
    this.sessionBridge.session = fork
    this.sessionId = fork.id
    this.engine.sessionId = fork.id
    this.engine.clear()
    const restored = this.sessionBridge.loadMessages(fork.id)
    this.engine.compactSummary = restored.compactSummary || null
    this.engine.messages.push(...restored.messages)
    this.currentConv = { id: fork.id, title: fork.title, messages: this.engine.getMessages() }
    console.log(c.green(`\n[ok] Branched session: ${fork.id}\n`))
  }

  async cmdRewind() {
    const msgs = this.engine.messages
    if (!msgs.length) { console.log(c.gray('\nEmpty\n')); return }
    const turns = listEditableTurns(msgs, 50)
    if (!turns.length) { console.log(c.gray('\nNo editable turns\n')); return }
    const sel = await this.selectList(turns.map(t => `Turn ${t.num}: ${t.text}`), { title: 'Rewind to' })
    if (!sel?.length) return
    this.engine.messages = msgs.slice(0, turns[sel[0]].idx)
    await this.persistSession()
    console.log(c.green(`\n[ok] Rewound to turn ${turns[sel[0]].num}\n`))
  }

  cmdRedo() {
    console.log(c.gray('\nRedo is not available after the current rewind operation. Use /history to inspect the active conversation.\n'))
  }

  async cmdRecall(query) {
    if (!query) { console.log(c.gray('\nUsage: /recall <query>\n')); return }
    const memoryDir = join(this.cwd || process.cwd(), '.chovy', 'memory')
    let llm = null
    try { llm = createLLMClient() } catch {}
    const results = await recallMemories(query, memoryDir, { llmClient: llm, limit: 5 })
    if (!results.length) { console.log(c.gray('\n(no relevant memories)\n')); return }
    console.log(c.yellow('\nMemory recall for "' + query + '":\n'))
    for (const r of results) {
      console.log(c.cyan('--- ' + r.header.filename + ' ---'))
      const display = r.content.slice(0, 500)
      console.log(display + (r.content.length > 500 ? '\n...' : ''))
      console.log()
    }
  }

  async cmdCompose(task) {
    if (!task) { console.log(c.gray('\nUsage: /compose <task description>\n')); return }
    console.log(c.yellow('\n[starting Compose pipeline...]\n'))
    try {
      // 接线真实 step 执行器：用 engine 的 provider/权限启动 general-purpose 子代理，
      // 让 spec→plan→implement→verify 四步都真实落地（原实现 implement 阶段是占位符）。
      const implementStep = createAgentImplementer({
        cwd: this.cwd || process.cwd(),
        provider: this.engine?.provider,
        providerKey: this.engine?.providerKey,
        model: this.engine?.model,
        permissionCtx: this.engine?.permissionCtx,
        config: this.engine?.runtimeConfig,
      })
      const result = await compose(task, {
        cwd: this.cwd || process.cwd(),
        providerKey: this.engine?.providerKey,
        model: this.engine?.model,
        implementStep,
      })
      const ok = result.verdict && result.verdict.ok
      console.log(ok ? c.green('\nCompose PASS | ' + result.dir + '\n') : c.red('\nCompose FAIL | ' + result.dir + '\n'))
    } catch (err) {
      console.log(c.red('\nCompose error: ' + err.message + '\n'))
    }
  }

  async cmdCoordinator(args) {
    const input = parseCoordinatorCommand(args, this.sessionId)
    if (!input) {
      console.log(c.gray('\nUsage: /coordinator <task> [--write] [--agent <type>] [--tier <tier>] [--model <model>] [--max-turns <n>] [--arbitrate|--no-arbitrate] [--auto-route|--no-auto-route]\n'))
      return
    }
    await this.callRuntimeTool('Coordinator', input, 'Coordinator dispatch')
  }

  async cmdDream() {
    console.log(c.yellow('\n[starting Dream consolidation...]\n'))
    const mgr = new DreamManager()
    const result = await mgr.run(this.cwd || process.cwd())
    if (result.success) console.log(c.green('\nDream complete: ' + (result.summary || '') + '\n'))
    else console.log(c.red('\nDream error: ' + result.error + '\n'))
  }

  async cmdDistill() {
    console.log(c.yellow('\n[starting Distill workflow miner...]\n'))
    const mgr = new DistillManager()
    const result = await mgr.run(this.cwd || process.cwd())
    if (result.success) {
      const detail = result.added ? ' (' + result.added + ' added)' : ''
      console.log(c.green('\nDistill complete: ' + (result.summary || '') + detail + '\n'))
    } else {
      console.log(c.red('\nDistill error: ' + result.error + '\n'))
    }
  }

  cmdAgents() {
    const agents = getActiveAgents(this.cwd || process.cwd()).filter(agent => !agent.hidden)
    if (!agents.length) { console.log(c.gray('\nNo agents available.\n')); return }
    console.log(c.yellow('\nAgents:'))
    for (const agent of agents) {
      const type = agent.agentType || agent.name
      const mode = agent.background ? 'background' : (agent.mode || 'agent')
      const source = agent.source || 'builtin'
      const summary = agent.whenToUse || agent.description || ''
      console.log(`  ${c.cyan(type.padEnd(20))} ${c.gray(mode.padEnd(12))} ${source.padEnd(10)} ${summary}`)
    }
    console.log()
  }

  async cmdSkill(args) {
    const parsed = parseSkillCommand(args)
    if (!parsed) { console.log(c.gray('\nUsage: /skill [list|search <query>|run <name> [args]]\n')); return }

    if (parsed.action === 'list' || parsed.action === 'search') {
      const registry = new SkillRegistry(this.cwd || process.cwd())
      registry.load()
      const skills = parsed.action === 'search' && parsed.query ? registry.search(parsed.query) : registry.list()
      if (!skills.length) { console.log(c.gray('\nNo skills found.\n')); return }
      console.log(c.yellow('\nSkills:'))
      for (const skill of skills) {
        const aliases = skill.aliases?.length ? c.gray(` /${skill.aliases.join(',/')}`) : ''
        const mode = skill.context === 'fork' ? `fork:${skill.agent || 'agent'}` : 'inline'
        console.log(`  ${c.cyan('/' + skill.name)}${aliases} ${c.gray(mode)} ${skill.description || skill.whenToUse || ''}`)
      }
      console.log()
      return
    }

    await this.callRuntimeTool('Skill', { skill: parsed.skill, args: parsed.args }, `Skill ${parsed.skill}`)
  }

  async cmdActor(args) {
    const op = parseActorCommand(args, this.sessionId)
    if (!op) { console.log(c.gray('\nUsage: /actor [list|status <id>|get <id>|cancel <id>|spawn <agent> <task> [--background]]\n')); return }
    await this.callRuntimeTool('Actor', { operation: op }, `Actor ${op.action}`)
  }

  async cmdTask(args) {
    const op = parseTaskCommand(args, this.sessionId)
    if (!op) { console.log(c.gray('\nUsage: /task [list [--all]|create <summary>|start <id>|done <id>|block <id>|get <id>|rename <id> <summary>]\n')); return }
    await this.callRuntimeTool('Task', { operation: op }, `Task ${op.action}`)
  }

  async cmdNote(args) {
    const parsed = parseNoteCommand(args, this.sessionId)
    if (!parsed) { console.log(c.gray('\nUsage: /note [read|write <text>]\n')); return }
    await this.callRuntimeTool(parsed.toolName, parsed.input, parsed.toolName)
  }

  async cmdCheckpoint(args) {
    const parsed = parseCheckpointCommand(args, this.sessionId)
    if (!parsed) { console.log(c.gray('\nUsage: /checkpoint [save [summary]|load [session-id]]\n')); return }
    await this.callRuntimeTool(parsed.toolName, parsed.input, parsed.toolName)
  }

  async cmdWorkflow(args) {
    const op = parseWorkflowCommand(args)
    if (!op) { console.log(c.gray('\nUsage: /workflow [run <task>|status <run-id>|wait <run-id> [--timeout ms]|cancel <run-id>]\n')); return }
    await this.callRuntimeTool('Workflow', { operation: op }, `Workflow ${op.action}`)
  }

  async cmdLsp(args) {
    const input = parseLspCommand(args)
    if (!input) { console.log(c.gray('\nUsage: /lsp [diagnostics|definitions|references|hover] <file> [line] [column]\n')); return }
    await this.callRuntimeTool('LSP', input, `LSP ${input.action}`)
  }

  async cmdWatch(args) {
    const parsed = parseWatchCommand(args)
    if (!parsed) { console.log(c.gray('\nUsage: /watch [status|start [path...]|stop|changes [limit]|files [limit]]\n')); return }
    const cwd = this.cwd || process.cwd()

    if (parsed.action === 'start') {
      const paths = parsed.paths.length ? parsed.paths : ['.']
      const roots = []
      for (const item of paths) {
        const target = resolve(cwd, item)
        const safety = checkPathSafety(target, cwd)
        if (!safety.safe) { console.log(c.red(`\n${safety.message || 'Watch path is not safe'}\n`)); return }
        let info
        try {
          info = await stat(target)
        } catch {
          console.log(c.red(`\nWatch path not found: ${target}\n`))
          return
        }
        if (!info.isDirectory()) { console.log(c.red(`\nWatch path must be a directory: ${target}\n`)); return }
        roots.push(target)
      }

      const watcher = this.ensureFileWatcher()
      await watcher.start(roots)
      const rootList = roots.map(path => relative(cwd, path).replaceAll('\\', '/') || '.').join(', ')
      console.log(c.green(`\n[watch] started: ${rootList}\n`))
      return
    }

    if (parsed.action === 'stop') {
      if (!this.fileWatcher) { console.log(c.gray('\nWorkspace watcher is already stopped.\n')); return }
      await this.fileWatcher.stop()
      console.log(c.green('\n[watch] stopped\n'))
      return
    }

    if (parsed.action === 'changes') {
      console.log('\n' + renderWatchChanges(this.watchChanges || [], cwd, parsed.limit || 10) + '\n')
      return
    }

    if (parsed.action === 'files') {
      console.log('\n' + renderWatchFiles(this.fileWatcher, cwd, parsed.limit || 40) + '\n')
      return
    }

    console.log('\n' + renderWatchStatus(this.fileWatcher, this.watchChanges || [], cwd) + '\n')
  }

  ensureFileWatcher() {
    if (this.fileWatcher) return this.fileWatcher
    const cwd = this.cwd || process.cwd()
    const watcher = this.createFileWatcher?.({ cwd }) || new FileWatcher({ cwd })
    this.watchChanges = this.watchChanges || []
    watcher.on('change', event => {
      this.watchChanges.push(event)
      if (this.watchChanges.length > 100) this.watchChanges.splice(0, this.watchChanges.length - 100)
    })
    watcher.on('watcherError', event => {
      this.watchChanges.push({ type: 'error', path: event.path, relativePath: relative(cwd, event.path || '').replaceAll('\\', '/'), timestamp: Date.now(), message: event.message })
      if (this.watchChanges.length > 100) this.watchChanges.splice(0, this.watchChanges.length - 100)
    })
    this.fileWatcher = watcher
    return watcher
  }

  async cmdVoice(args) {
    const parsed = parseVoiceCommand(args)
    if (!parsed) { console.log(c.gray('\nUsage: /voice transcribe <audio-file> [--lang <code>] [--submit]\n')); return }
    if (parsed.action === 'status') {
      console.log(c.gray('\nVoice file transcription is available with /voice transcribe <audio-file> [--lang <code>] [--submit]. Real-time microphone dictation is not enabled in this REPL build.\n'))
      return
    }

    const audioPath = resolve(this.cwd || process.cwd(), parsed.audioPath)
    const safety = checkPathSafety(audioPath, this.cwd || process.cwd())
    if (!safety.safe) { console.log(c.red(`\n${safety.message || 'Audio path is not safe'}\n`)); return }
    const ext = extname(audioPath).toLowerCase()
    const audioExtensions = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.webm'])
    if (!audioExtensions.has(ext)) { console.log(c.red(`\nUnsupported audio file type: ${ext || '(none)'}\n`)); return }

    const voice = this.voiceInput || new VoiceInput({ language: parsed.language || 'en' })
    const result = await voice.transcribe(audioPath)
    const text = String(result?.text || '').trim()
    if (!text) { console.log(c.gray('\nVoice transcription returned no text.\n')); return }
    if (parsed.submit) {
      console.log(c.green('\n[voice submitted]\n'))
      await this.runAgent(text)
      return
    }
    console.log(c.green('\nVoice transcript:\n') + text + '\n')
  }

  loadMCPConfigOnce() {
    if (this._mcpConfigLoaded) return
    this._mcpConfigLoaded = true
    const config = this.engine.runtimeConfig?.mcp
    if (config) this.mcpManager.loadConfigSync(config)
  }

  refreshRuntimeTools() {
    const mcpTools = this.mcpManager.getAllTools()
    this.engine.tools = assembleToolPool({ baseTools: [...this.baseTools, ...mcpTools], mode: this.currentMode })
    return this.engine.tools
  }

  async cmdMcp(args) {
    const parsed = parseMcpCommand(args)
    if (!parsed) { console.log(c.gray('\nUsage: /mcp [status|tools|connect <server>|disconnect <server>]\n')); return }
    this.loadMCPConfigOnce()

    if (parsed.action === 'connect') {
      await this.mcpManager.connect(parsed.server)
      this.refreshRuntimeTools()
      console.log('\n' + renderMcpStatus({ [parsed.server]: this.mcpManager.getServerStatus(parsed.server) }) + '\n')
      return
    }
    if (parsed.action === 'disconnect') {
      await this.mcpManager.disconnect(parsed.server)
      this.refreshRuntimeTools()
      console.log(c.green(`\n[ok] Disconnected MCP server: ${parsed.server}\n`))
      return
    }
    if (parsed.action === 'tools') {
      const tools = this.mcpManager.getAllTools().filter(tool => !parsed.server || tool.mcpInfo?.serverName === parsed.server)
      if (!tools.length) { console.log(c.gray('\nNo connected MCP tools.\n')); return }
      console.log(c.yellow('\nMCP tools:'))
      for (const tool of tools) {
        const mode = tool.isReadOnly?.({}) ? 'read' : (tool.isDestructive?.({}) ? 'danger' : 'write')
        console.log(`  ${c.cyan(tool.name.padEnd(32))} ${c.gray(mode.padEnd(7))} ${tool.description || ''}`)
      }
      console.log()
      return
    }
    console.log('\n' + renderMcpStatus(this.mcpManager.getStatus()) + '\n')
  }

  async cmdPlugin() {
    const registry = new PluginRegistry({ cwd: this.cwd || process.cwd() })
    await registry.load()
    const plugins = registry.list()
    if (!plugins.length) { console.log(c.gray('\nNo plugins loaded.\n')); return }
    console.log(c.yellow('\nPlugins:'))
    for (const plugin of plugins) {
      const hooks = Object.keys(plugin.hooks || {}).length
      console.log(`  ${c.cyan(plugin.name.padEnd(22))} ${String(plugin.version || '').padEnd(10)} ${c.gray(`hooks:${hooks}`)} ${plugin.path || 'runtime'}`)
    }
    console.log()
  }

  async cmdWorktree(args) {
    const parsed = parseWorktreeCommand(args, this.sessionId)
    if (!parsed) { console.log(c.gray('\nUsage: /worktree [list|get <id>|session [session-id]]\n')); return }
    const baseDir = resolve(this.cwd || process.cwd(), '.cc', 'worktrees')
    const manager = new Worktree({ baseDir })
    if (parsed.action === 'get') {
      const info = await manager.getMetadata(parsed.id)
      console.log('\n' + (info ? renderWorktrees([info]) : `Worktree not found: ${parsed.id}`) + '\n')
      return
    }
    if (!existsSync(baseDir)) {
      console.log('\n' + (parsed.action === 'session' ? `No worktree for session: ${parsed.sessionId}` : renderWorktrees([])) + '\n')
      return
    }
    if (parsed.action === 'session') {
      const info = await manager.getBySession(parsed.sessionId)
      console.log('\n' + (info ? renderWorktrees([info]) : `No worktree for session: ${parsed.sessionId}`) + '\n')
      return
    }
    console.log('\n' + renderWorktrees(await manager.list()) + '\n')
  }

  async callRuntimeTool(toolName, input, label = toolName) {
    const tool = this.engine.tools.find(t => t.name === toolName)
    if (!tool) { console.log(c.red(`\n${toolName} tool is not available in the current mode\n`)); return null }
    const permission = await this.engine.permissionCtx?.check?.(tool, input, { autoApprove: true })
    if (permission && !permission.allowed) {
      const message = permission.message || permission.reason || 'Permission denied'
      console.log(c.red(`\n${toolName} denied: ${message}\n`))
      return null
    }
    const result = await tool.call(input, {
      cwd: this.cwd || process.cwd(),
      model: this.engine.model,
      providerKey: this.engine.providerKey,
      provider: this.engine.provider,
      messages: this.engine.messages,
      sessionId: this.sessionId,
      runtimeConfig: this.engine.runtimeConfig,
      permissionCtx: this.engine.permissionCtx,
    })
    const output = result?.output || '(no output)'
    console.log((result?.isError ? c.red(`\n${label} failed:\n`) : c.green(`\n${label}:\n`)) + output + '\n')
    return result
  }


  cmdConfig() {
    const u = this.engine.getTokenUsage()
    console.log(c.yellow('\nConfig:'))
    console.log(`  ${c.gray('Model:')}    ${this.engine.model}`)
    console.log(`  ${c.gray('Provider:')} ${this.engine.provider.name}`)
    console.log(`  ${c.gray('Permission:')}${this.engine.permissionCtx.mode}`)
    console.log(`  ${c.gray('Context:')}   ${fmtTk(u.limit)} max`)
    console.log(`  ${c.gray('Plan:')}      ${this.planMode ? 'on' : 'off'}`)
    console.log()
  }

  async cmdPermissions(args) {
    const parsed = parsePermissionCommand(args)
    if (!parsed) {
      console.log(c.red('\nUsage: /permissions [mode|list [--project|--global]|add|set <tool> <pattern> [allow|ask|deny] [--global]|delete <tool> <pattern> [--global]]\n'))
      return
    }
    if (parsed.action === 'list') {
      const sourceConfig = parsed.scope
        ? await loadJsonConfig(permissionConfigPath(this.cwd || this.engine.cwd || process.cwd(), parsed.scope))
        : { permission: this.engine.runtimeConfig?.permission }
      const scopeLabel = parsed.scope ? `${parsed.scope} config` : 'effective runtime config'
      console.log(c.yellow(`\nPermission: ${c.cyan(this.engine.permissionCtx.mode)}`))
      console.log(c.gray('  Modes: default, auto, acceptEdits, dontAsk, bypassPermissions'))
      console.log(c.gray(`  Rules (${scopeLabel}):`))
      console.log(renderPermissionRules(sourceConfig.permission))
      console.log()
      return
    }
    if (parsed.action === 'mode') {
      this.engine.permissionCtx.setMode(parsed.mode)
      console.log(c.green(`\n[ok] ${parsed.mode}\n`))
      return
    }

    const configPath = permissionConfigPath(this.cwd || this.engine.cwd || process.cwd(), parsed.scope)
    const config = await loadJsonConfig(configPath)
    let nextConfig
    if (parsed.action === 'delete') {
      const deleted = deletePermissionRuleConfig(config, parsed)
      if (!deleted.removed) {
        console.log(c.yellow(`\nPermission rule not found (${parsed.scope}): ${parsed.tool} ${parsed.pattern}\n`))
        return
      }
      nextConfig = deleted.config
    } else {
      nextConfig = applyPermissionRuleConfig(config, parsed)
    }
    await mkdir(dirname(configPath), { recursive: true })
    await atomicWriteFile(configPath, JSON.stringify(nextConfig, null, 2), 'utf-8')
    const runtimeConfig = parsed.action === 'delete'
      ? deletePermissionRuleConfig({ permission: this.engine.runtimeConfig?.permission }, parsed).config
      : applyPermissionRuleConfig({ permission: this.engine.runtimeConfig?.permission }, parsed)
    this.engine.runtimeConfig = { ...(this.engine.runtimeConfig || {}), permission: runtimeConfig.permission }
    this.engine.permissionCtx.loadPermissionConfig(runtimeConfig.permission)
    this.engine.tools = assembleToolPool({ baseTools: this.baseTools, mode: this.currentMode, permissionRules: runtimeConfig.permission })
    console.log(c.green(parsed.action === 'delete'
      ? `\n[ok] ${parsed.scope} permission rule deleted: ${parsed.tool} ${parsed.pattern}`
      : `\n[ok] ${parsed.scope} permission rule ${parsed.action === 'set' ? 'updated' : 'added'}: ${parsed.tool} ${parsed.pattern} -> ${parsed.ruleAction}`))
    console.log(c.gray(configPath + '\n'))
  }

  cmdTheme(n) {
    const available = listThemes()
    if (!n) { console.log(c.gray(`\nTheme: ${this.theme}\nAvailable: ${available.join(', ')}\n`)); return }
    const applied = applyTheme(n)
    if (!applied) {
      console.log(c.red(`\nUnknown theme: ${n}\nAvailable: ${available.join(', ')}\n`))
      return
    }
    this.theme = applied
    console.log(c.green(`\n[ok] Theme: ${applied}\n`))
  }

  cmdVim() {
    console.log(c.gray('\nVim key mode is not enabled in this REPL build. Existing readline-style shortcuts remain active.\n'))
  }

  async cmdInit() {
    const p = join(this.engine.cwd, 'AGENTS.md')
    try {
      const info = await stat(p)
      if (!info.isFile()) throw new Error(`AGENTS.md path exists but is not a file: ${p}`)
      console.log(c.gray(`\nExists: ${p}\n`))
      return
    } catch (err) {
      if (err?.code !== 'ENOENT') throw new Error(`Failed to inspect AGENTS.md path ${p}: ${err.message}`, { cause: err })
    }
    await atomicWriteFile(p, '# AGENTS.md\n\n## Project\n\n## Stack\n\n## Commands\n```bash\n# build\n# test\n```\n', 'utf-8')
    console.log(c.green(`\n[ok] Created: ${p}\n`))
  }

  async cmdMemory() {
    const { MemoryManager } = await import('../memory/MemoryManager.mjs')

    const baseDir = join(this.engine.cwd, '.chovy', 'memory')
    const manager = new MemoryManager(baseDir)

    try {
      const context = await manager.loadContext(this.engine.cwd)
      if (context.trim()) {
        console.log(c.yellow('\nMemories:'))
        console.log(context)
      } else {
        console.log(c.gray('\nNo memories stored yet. Use MemoryWrite to save some.\n'))
      }
    } finally {
      manager.close()
    }
  }
}

function fmtTk(n) {
  if (!n) return '0'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k'
  return String(n)
}

function renderTokenSummary({ inputTokens, outputTokens, cacheRead, toolCalls, duration, contextUsed }) {
  const parts = []
  const t = inputTokens + outputTokens
  if (t > 0) {
    parts.push(`${c.gray('in:')}${c.cyan(fmtTk(inputTokens))}`)
    parts.push(`${c.gray('out:')}${c.green(fmtTk(outputTokens))}`)
    if (cacheRead > 0) parts.push(`${c.gray('cache:')}${c.magenta(fmtTk(cacheRead))}`)
  }
  if (toolCalls > 0) parts.push(`${c.gray('tools:')}${c.yellow(toolCalls)}`)
  parts.push(`${c.gray('ctx:')}${contextUsed > 80 ? c.red(contextUsed+'%') : c.cyan(contextUsed+'%')}`)
  parts.push(`${c.gray(duration+'s')}`)
  return `${c.gray('  猡?')}${parts.join(c.gray(' 路 '))}`
}
