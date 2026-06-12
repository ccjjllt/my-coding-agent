// ============================================================
// Slash command execution for the Chovy TUI
// ============================================================

import { existsSync, writeFileSync } from 'fs'
import { spawnSync } from 'child_process'
import { resolve } from 'path'
import { PROVIDERS } from '../../services/providers.mjs'
import { getMemoryManager } from '../../memory/sharedManager.mjs'
import { DreamManager } from '../../dream/DreamManager.mjs'
import { DistillManager } from '../../distill/DistillManager.mjs'
import { ComposeRun } from '../../compose/Compose.mjs'
import { createLLMClient } from '../../services/llmClient.mjs'
import { BUILTIN_COMMANDS, listCommandsByCategory } from '../CommandCatalog.mjs'
import { messageText } from '../runtime/TUIRuntime.mjs'

export const TUI_HANDLED_COMMANDS = new Set([
  'clear', 'reset', 'new', 'restart', 'sessions', 'resume', 'continue', 'save', 'rename', 'export',
  'model', 'models', 'providers', 'provider', 'mode', 'permissions', 'permission',
  'status', 'context', 'cost', 'stats', 'usage', 'compact', 'think', 'thinking',
  'summarize', 'plan', 'memory', 'recall', 'dream', 'distill', 'compose', 'diff', 'copy',
  'branch', 'rewind', 'undo', 'redo', 'review', 'init', 'config', 'theme',
  'themes', 'vim', 'history', 'delete', 'help', 'exit', 'quit', 'q',
])

export function renderTUIHelp(commands = BUILTIN_COMMANDS) {
  const rows = []
  for (const [category, group] of listCommandsByCategory(commands)) {
    rows.push(category)
    for (const command of group) {
      rows.push(`  ${(command.usage || '/' + command.name).padEnd(24)} ${command.description}`)
    }
    rows.push('')
  }
  rows.push('Input shortcuts')
  rows.push('  !<command>              run a shell command and add the result to the session')
  rows.push('  @path                   attach a workspace file to a prompt')
  rows.push('  Ctrl+J                  insert a newline')
  rows.push('  PageUp/PageDown         scroll messages')
  return rows.join('\n')
}

export class TUICommandHandler {
  constructor(runtime) {
    this.runtime = runtime
    this.app = runtime.app
  }

  async handle({ command, args }) {
    const name = String(command || '').toLowerCase()
    const argText = String(args || '').trim()
    try {
      switch (name) {
        case 'clear':
        case 'reset': return this.clear()
        case 'new':
        case 'restart': return this.newSession()
        case 'sessions': return this.sessions()
        case 'resume': return this.resume(argText)
        case 'continue': return this.continueLatest()
        case 'save': return this.save()
        case 'rename': return this.rename(argText)
        case 'export': return this.export(argText)
        case 'model': return this.model(argText)
        case 'models':
        case 'providers': return this.providers()
        case 'provider': return this.provider()
        case 'mode': return this.mode(argText)
        case 'permissions':
        case 'permission': return this.permissions(argText)
        case 'status': return this.status()
        case 'context': return this.context()
        case 'cost':
        case 'stats':
        case 'usage': return this.cost()
        case 'compact':
        case 'summarize': return this.compact()
        case 'think':
        case 'thinking': return this.think(argText)
        case 'plan': return this.plan()
        case 'memory': return this.memory()
        case 'recall': return this.recall(argText)
        case 'dream': return this.dream()
        case 'distill': return this.distill()
        case 'compose': return this.compose(argText)
        case 'diff': return this.diff(argText)
        case 'copy': return this.copy()
        case 'branch': return this.branch()
        case 'rewind':
        case 'undo': return this.rewind(argText)
        case 'redo': return this.redo()
        case 'review': return this.review(argText)
        case 'init': return this.init()
        case 'config': return this.config()
        case 'theme':
        case 'themes': return this.theme(argText)
        case 'vim': return this.vim()
        case 'history': return this.history()
        case 'delete': return this.delete(argText)
        case 'help': return this.help()
        case 'exit':
        case 'quit':
        case 'q': return this.app.emit('exit')
        default:
          this.app.addMessage('assistant', `Unknown command: /${name}. Use /help to list available commands.`, { kind: 'command' })
      }
    } catch (err) {
      this.app.markError(err.message)
      this.app.addMessage('assistant', `Command error: ${err.message}`, { kind: 'error' })
    }
  }

  clear() {
    this.app.clearMessages()
    this.runtime.getEngine().clear()
    this.runtime.persist()
  }

  newSession() {
    const session = this.runtime.newSession()
    this.app.addMessage('system', `New session: ${session.id}`, { kind: 'session' })
  }

  sessions() {
    const sessions = this.runtime.sessionBridge.list(30)
    this.app.addMessage('assistant', sessions.length
      ? sessions.map(s => `${s.id}  ${s.title}  ${new Date(s.time.updated).toLocaleString()}`).join('\n')
      : 'No saved sessions.', { kind: 'session' })
  }

  resume(sessionId) {
    if (!sessionId) {
      this.app.addMessage('assistant', 'Usage: /resume <session-id>', { kind: 'session' })
      return
    }
    const target = this.runtime.resumeSession(sessionId)
    if (!target) this.app.addMessage('assistant', 'Session not found.', { kind: 'session' })
    else this.app.addMessage('system', `Resumed session: ${target.title}`, { kind: 'session' })
  }

  continueLatest() {
    const target = this.runtime.resumeSession(null, { latest: true })
    if (!target) this.app.addMessage('assistant', 'No session to continue.', { kind: 'session' })
    else this.app.addMessage('system', `Resumed session: ${target.title}`, { kind: 'session' })
  }

  save() {
    this.runtime.persist()
    this.app.addMessage('system', `Saved session: ${this.runtime.currentSession.id}`, { kind: 'session' })
  }

  rename(title) {
    if (!title) {
      this.app.addMessage('assistant', 'Usage: /rename <title>', { kind: 'session' })
      return
    }
    this.runtime.currentSession = this.runtime.sessionBridge.rename(title, this.runtime.currentSession.id)
    this.app.addMessage('system', `Renamed: ${title}`, { kind: 'session' })
  }

  async export(path) {
    const data = await this.runtime.sessionBridge.export(this.runtime.currentSession.id)
    const out = path || resolve(this.runtime.cwd, `.chovy-session-${this.runtime.currentSession.id.slice(0, 8)}.json`)
    writeFileSync(out, JSON.stringify(data, null, 2), 'utf-8')
    this.app.addMessage('system', `Exported: ${out}`, { kind: 'session' })
  }

  model(name) {
    if (!name) {
      this.app.addMessage('assistant', `Current model: ${this.runtime.resolved.model}`, { kind: 'model' })
      return
    }
    const resolved = this.runtime.setModel(name)
    this.app.addMessage('system', `Model changed to ${resolved.model}`, { kind: 'model' })
  }

  providers() {
    this.app.addMessage('assistant', Object.entries(PROVIDERS).map(([key, provider]) => {
      const ready = process.env[provider.apiKeyEnv] ? 'ready' : 'missing key'
      return `${key.padEnd(16)} ${provider.name.padEnd(14)} ${ready}  ${provider.models.join(', ')}`
    }).join('\n'), { kind: 'model' })
  }

  provider() {
    this.app.addMessage('assistant', `${this.runtime.resolved.provider.name}\n${this.runtime.resolved.provider.baseUrl}`, { kind: 'model' })
  }

  mode(name) {
    if (!name) {
      this.app.addMessage('assistant', `Current mode: ${this.runtime.currentMode}\n` + this.runtime.modeRegistry.listPrimary().map(mode => `${mode.name.padEnd(10)} ${mode.description}`).join('\n'), { kind: 'mode' })
      return
    }
    const mode = this.runtime.setMode(name)
    if (!mode) this.app.addMessage('assistant', `Unknown mode: ${name}`, { kind: 'mode' })
    else this.app.addMessage('system', `Mode: ${this.runtime.currentMode}`, { kind: 'mode' })
  }

  permissions(mode) {
    if (!mode) {
      this.app.addMessage('assistant', `Permission mode: ${this.runtime.permissionMode}\nAvailable: default, auto, acceptEdits, dontAsk, bypass`, { kind: 'settings' })
      return
    }
    this.runtime.setPermissionMode(mode)
    this.app.addMessage('system', `Permission mode: ${this.runtime.permissionMode}`, { kind: 'settings' })
  }

  status() {
    const qe = this.runtime.getEngine()
    this.app.addMessage('assistant', JSON.stringify({
      session: this.runtime.currentSession.id,
      mode: this.runtime.currentMode,
      permissionMode: this.runtime.permissionMode,
      stats: qe.getStats(),
      context: qe.getContextStatus(),
      goal: qe.getGoal(),
    }, null, 2), { kind: 'status' })
  }

  context() {
    this.app.addMessage('assistant', JSON.stringify(this.runtime.getEngine().getContextStatus(), null, 2), { kind: 'context' })
  }

  cost() {
    this.app.addMessage('assistant', this.runtime.getEngine().getCostReport().formatted, { kind: 'cost' })
  }

  async compact() {
    const qe = this.runtime.getEngine()
    this.app.startActivity('Compacting context')
    const ok = await qe._autoCompact(qe.getNormalizedMessages())
    this.app.addMessage('system', ok ? 'Context compacted.' : 'Compaction failed.', { kind: 'context' })
    this.app.markSuccess(ok ? 'Compacted' : 'Compaction failed')
    this.runtime.persist()
  }

  think(text) {
    const qe = this.runtime.getEngine()
    qe.customSystemPrompt = text === 'off' ? null : text
    qe._systemPrompt = null
    this.app.addMessage('system', text === 'off' ? 'Thinking hint cleared.' : 'Thinking hint updated.', { kind: 'mode' })
  }

  plan() {
    this.runtime.setMode(this.runtime.currentMode === 'plan' ? 'build' : 'plan')
    this.app.addMessage('system', `Mode: ${this.runtime.currentMode}`, { kind: 'mode' })
  }

  async memory() {
    const manager = getMemoryManager(resolve(this.runtime.cwd, '.claude', 'memory'))
    const context = await manager.loadContext(this.runtime.cwd)
    this.app.addMessage('assistant', context || 'No memory context found.', { kind: 'memory' })
  }

  async recall(query) {
    if (!query) {
      this.app.addMessage('assistant', 'Usage: /recall <query>', { kind: 'memory' })
      return
    }
    const { recallMemories } = await import('../../memory/MemoryRecall.mjs')
    const matches = await recallMemories(query, resolve(this.runtime.cwd, '.claude', 'memory'), { limit: 8 })
    this.app.addMessage('assistant', matches.length
      ? matches.map(m => `${m.header.filename}\n${m.content.slice(0, 600)}`).join('\n\n---\n\n')
      : 'No matching memories.', { kind: 'memory' })
  }

  async dream() {
    this.app.startActivity('Running dream consolidation')
    const manager = new DreamManager()
    const result = await manager.run(this.runtime.cwd)
    manager.close?.()
    this.app.addMessage('assistant', JSON.stringify(result, null, 2), { kind: 'memory' })
    this.app.markSuccess('Dream complete')
  }

  async distill() {
    this.app.startActivity('Running distill')
    const manager = new DistillManager()
    const result = await manager.run(this.runtime.cwd)
    manager.close?.()
    this.app.addMessage('assistant', JSON.stringify(result, null, 2), { kind: 'memory' })
    this.app.markSuccess('Distill complete')
  }

  async compose(task) {
    if (!task) {
      this.app.addMessage('assistant', 'Usage: /compose <task>', { kind: 'compose' })
      return
    }
    this.app.startActivity('Running compose pipeline')
    const compose = new ComposeRun({
      cwd: this.runtime.cwd,
      llm: createLLMClient({
        providerKey: this.runtime.resolved.providerKey,
        model: this.runtime.resolved.model,
        provider: this.runtime.resolved.provider,
      }),
    })
    const result = await compose.run(task)
    this.app.addMessage('assistant', JSON.stringify(result, null, 2), { kind: 'compose' })
    this.app.markSuccess('Compose complete')
  }

  async diff(path) {
    const result = await this.runtime.shell.execute(`git diff -- ${path || ''}`.trim())
    this.app.addMessage('assistant', this.runtime.shell.formatOutput(result) || 'No diff.', { kind: 'git' })
  }

  copy() {
    const last = [...this.app.messages].reverse().find(m => m.role === 'assistant' && String(m.content || '').trim())
    if (!last) {
      this.app.addMessage('assistant', 'Nothing to copy yet.', { kind: 'session' })
      return
    }
    if (copyToClipboard(last.content)) {
      this.app.addMessage('system', 'Copied last assistant response to clipboard.', { kind: 'copy' })
      return
    }
    this.app.addMessage('assistant', last.content, { kind: 'copy' })
  }

  branch() {
    this.runtime.persist()
    const fork = this.runtime.sessionBridge.manager.forkSession(this.runtime.currentSession.id)
    if (!fork) {
      this.app.addMessage('assistant', 'Unable to branch the current session.', { kind: 'session' })
      return
    }
    this.runtime.currentSession = fork
    this.runtime.sessionBridge.session = fork
    this.runtime.engine = null
    this.app.clearMessages()
    this.runtime.getEngine()
    this.runtime.updateRuntimeStatus()
    this.app.addMessage('system', `Branched session: ${fork.id}`, { kind: 'session' })
  }

  rewind(turn) {
    const target = Number(turn)
    if (!Number.isInteger(target) || target < 1) {
      this.app.addMessage('assistant', 'Usage: /rewind <turn-number>', { kind: 'history' })
      return
    }
    const messages = this.runtime.getEngine().messages
    let n = 0
    let keepUntil = -1
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role === 'user' && messageText(messages[i])) {
        n++
        if (n === target) {
          keepUntil = i
          break
        }
      }
    }
    if (keepUntil < 0) {
      this.app.addMessage('assistant', 'Turn not found. Use /history to inspect available turns.', { kind: 'history' })
      return
    }
    this.runtime.getEngine().messages = messages.slice(0, keepUntil)
    this.runtime.persist()
    this.app.addMessage('system', `Rewound before turn ${target}.`, { kind: 'history' })
  }

  redo() {
    this.app.addMessage('assistant', 'Redo is not available after the current rewind operation. Use /history to inspect the active conversation.', { kind: 'history' })
  }

  async review(path) {
    await this.runtime.handleSubmit(`Review git changes in ${path || '.'}. List files changed, identify bugs and risks first, then summarize suggested fixes.`)
  }

  init() {
    const out = resolve(this.runtime.cwd, 'AGENTS.md')
    if (existsSync(out)) {
      this.app.addMessage('assistant', `Exists: ${out}`, { kind: 'settings' })
      return
    }
    writeFileSync(out, ['# AGENTS.md', '', '## Project', '', '## Commands', '', '```bash', '# test', '# build', '```', ''].join('\n'), 'utf-8')
    this.app.addMessage('system', `Created: ${out}`, { kind: 'settings' })
  }

  config() {
    const qe = this.runtime.getEngine()
    this.app.addMessage('assistant', JSON.stringify({
      cwd: this.runtime.cwd,
      model: this.runtime.resolved.model,
      provider: this.runtime.resolved.providerKey,
      mode: this.runtime.currentMode,
      permissionMode: this.runtime.permissionMode,
      tools: qe.tools.length,
      context: qe.getTokenUsage(),
    }, null, 2), { kind: 'settings' })
  }

  theme(name) {
    if (!name) {
      this.app.addMessage('assistant', 'Theme: terminal\nAvailable: terminal', { kind: 'settings' })
      return
    }
    this.app.addMessage('assistant', 'The TUI uses the terminal theme in this build.', { kind: 'settings' })
  }

  vim() {
    this.app.addMessage('assistant', 'Vim key mode is not enabled in this TUI build. Existing readline-style shortcuts remain active.', { kind: 'settings' })
  }

  history() {
    this.app.addMessage('assistant', this.runtime.getEngine().messages
      .map((m, i) => `${i + 1}. ${m.role}: ${messageText(m).slice(0, 120)}`)
      .join('\n') || 'No history.', { kind: 'history' })
  }

  delete(turn) {
    if (!turn || !this.runtime.getEngine().deleteTurn(Number(turn))) {
      this.app.addMessage('assistant', 'Usage: /delete <turn-number>', { kind: 'history' })
    } else {
      this.runtime.persist()
      this.app.addMessage('system', `Deleted turn ${turn}`, { kind: 'history' })
    }
  }

  help() {
    this.app.addMessage('assistant', renderTUIHelp(), { kind: 'help' })
  }
}

function copyToClipboard(text) {
  const input = String(text || '')
  const candidates = process.platform === 'win32'
    ? [['clip', []]]
    : process.platform === 'darwin'
      ? [['pbcopy', []]]
      : [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]]
  for (const [cmd, args] of candidates) {
    try {
      const result = spawnSync(cmd, args, { input, encoding: 'utf-8', stdio: ['pipe', 'ignore', 'ignore'] })
      if (result.status === 0) return true
    } catch {}
  }
  return false
}
