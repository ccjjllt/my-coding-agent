// ============================================================
// Slash command execution for the Chovy TUI
// ============================================================

import { existsSync } from 'fs'
import { mkdir, readFile, stat } from 'fs/promises'
import { homedir } from 'os'
import { dirname, extname, relative, resolve } from 'path'
import { PROVIDERS } from '../../services/providers.mjs'
import { getMemoryManager } from '../../memory/sharedManager.mjs'
import { DreamManager } from '../../dream/DreamManager.mjs'
import { DistillManager } from '../../distill/DistillManager.mjs'
import { ComposeRun, compose, createAgentImplementer } from '../../compose/Compose.mjs'
import { createLLMClient } from '../../services/llmClient.mjs'
import { BUILTIN_COMMANDS, listCommandsByCategory } from '../CommandCatalog.mjs'
import { MAX_GIT_DIFF_BYTES, runGitDiff } from '../../git/safeDiff.mjs'
import { copyToClipboard } from '../../utils/clipboard.mjs'
import { listEditableTurns } from '../../query/turns.mjs'
import { checkPathSafety } from '../../permissions/filesystem.mjs'
import { atomicWriteFile } from '../../memory/atomicWrite.mjs'
import { getActiveAgents } from '../../agents/loadAgentsDir.mjs'
import { SkillRegistry } from '../../skills/SkillRegistry.mjs'
import { Worktree } from '../../worktree/Worktree.mjs'
import { permissionModeFromString } from '../../permissions/PermissionMode.mjs'
import { VoiceInput } from '../../voice/Voice.mjs'
import { FileWatcher } from '../../watcher/FileWatcher.mjs'
import { TUIPluginRuntime, renderPluginActions, renderPluginRuntimeSummary } from '../runtime/TUIPluginRuntime.mjs'

const PERMISSION_ACTIONS = new Set(['allow', 'ask', 'deny'])
const PERMISSION_MODES = new Set(['default', 'auto', 'acceptEdits', 'dontAsk', 'bypassPermissions', 'plan'])
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.webm'])

export const TUI_HANDLED_COMMANDS = new Set([
  'clear', 'reset', 'new', 'restart', 'sessions', 'resume', 'continue', 'save', 'rename', 'export',
  'model', 'models', 'providers', 'provider', 'mode', 'permissions', 'permission',
  'status', 'tools', 'context', 'cost', 'stats', 'usage', 'compact', 'think', 'thinking',
  'summarize', 'plan', 'memory', 'recall', 'dream', 'distill', 'compose', 'diff', 'copy',
  'goal',
  'coordinator', 'coord', 'agents', 'skill', 'skills', 'actor', 'actors', 'task', 'tasks', 'note', 'notes', 'checkpoint', 'checkpoints',
  'workflow', 'workflows', 'lsp', 'watch', 'watcher', 'voice', 'mcp', 'plugin', 'plugins', 'worktree', 'worktrees',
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

export function formatGitDiffResult(result) {
  const lines = []
  const stdout = String(result?.stdout || '').trim()
  const stderr = String(result?.stderr || '').trim()
  const metadata = result?.metadata || {}
  const exitCode = Number.isFinite(result?.exitCode) ? result.exitCode : 0

  if (stdout) lines.push(stdout)
  if (stderr) lines.push(stderr)
  if (metadata.truncated) lines.push(`Output truncated after ${MAX_GIT_DIFF_BYTES} bytes`)
  if (metadata.timedOut) lines.push('git diff timed out')
  if (metadata.aborted) lines.push('git diff aborted')
  if (exitCode !== 0) lines.push(`Exit code: ${exitCode}`)

  return lines.join('\n') || 'No diff.'
}

export function renderRecentToolActivity(toolEvents = [], limit = 10) {
  return toolEvents.slice(-limit).map(event => {
    const id = Number.isFinite(event.id) ? `#${String(event.id).padEnd(3)}` : '    '
    const status = String(event.status || 'done').padEnd(7)
    const name = String(event.name || 'tool').padEnd(18)
    const duration = Number.isFinite(event.durationMs) ? ` ${event.durationMs}ms` : ''
    const input = event.input ? ` in:${event.input}` : ''
    const output = event.output ? ` out:${event.output}` : ''
    return `${id} ${status} ${name}${duration}${input}${output}`.trimEnd()
  })
}

export function renderToolActivityDetail(toolEvents = [], selector = 'last') {
  const events = Array.isArray(toolEvents) ? toolEvents : []
  const target = selectToolActivity(events, selector)
  if (!target) return `No tool activity found for: ${selector || 'last'}`

  const rows = [
    `Tool #${target.id ?? '?'} ${target.name || 'tool'}`,
    `status: ${target.status || 'unknown'}`,
  ]
  if (Number.isFinite(target.durationMs)) rows.push(`duration: ${target.durationMs}ms`)
  if (target.label) rows.push(`event: ${target.label}`)
  rows.push('', 'Input:', renderToolBlock(target.rawInput || target.input || '(empty)'))
  rows.push('', 'Output:', renderToolBlock(target.rawOutput || target.output || '(empty)'))
  return rows.join('\n')
}

function selectToolActivity(events, selector = 'last') {
  const text = String(selector || 'last').trim().toLowerCase()
  if (!events.length) return null
  if (!text || text === 'last' || text === 'latest') return events.at(-1)
  const id = Number(text.replace(/^#/, ''))
  if (Number.isFinite(id)) return events.find(event => event.id === id) || null
  return null
}

function renderToolBlock(value, max = 8000) {
  const text = String(value || '')
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

export function parseActorCommand(args, sessionId = 'current') {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
  const action = (parts.shift() || 'list').toLowerCase()

  if (action === 'list') return { action: 'list', session_id: sessionId }

  if (['status', 'get', 'cancel'].includes(action)) {
    const actorId = parts.shift()
    if (!actorId) return null
    return { action, actor_id: actorId, session_id: sessionId }
  }

  if (action === 'spawn') {
    const backgroundIndex = parts.indexOf('--background')
    const background = backgroundIndex >= 0
    if (background) parts.splice(backgroundIndex, 1)
    const agentType = parts.shift() || 'Explore'
    const task = parts.join(' ').trim()
    if (!task) return null
    return {
      action: 'spawn',
      agent_type: agentType,
      task,
      description: task.slice(0, 80),
      background,
      session_id: sessionId,
    }
  }

  return null
}

export function parseTaskCommand(args, sessionId = 'current') {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
  const action = (parts.shift() || 'list').toLowerCase()

  if (action === 'list') {
    const includeTerminal = parts.includes('--all') || parts.includes('--terminal')
    const status = parts.find(part => ['open', 'in_progress', 'blocked', 'done', 'abandoned'].includes(part))
    return { action: 'list', session_id: sessionId, include_terminal: includeTerminal, ...(status ? { status } : {}) }
  }

  if (action === 'create') {
    const summary = parts.join(' ').trim()
    if (!summary) return null
    return { action: 'create', summary, session_id: sessionId }
  }

  if (['get', 'start', 'done', 'block', 'unblock', 'abandon'].includes(action)) {
    const id = parts.shift()
    if (!id) return null
    const note = parts.join(' ').trim()
    return { action, id, session_id: sessionId, ...(note ? { event_summary: note } : {}) }
  }

  if (action === 'rename') {
    const id = parts.shift()
    const summary = parts.join(' ').trim()
    if (!id || !summary) return null
    return { action, id, summary, session_id: sessionId }
  }

  return null
}

export function parseNoteCommand(args, sessionId = 'current') {
  const text = String(args || '').trim()
  if (!text || text === 'read') return { toolName: 'NoteRead', input: { sessionId } }

  const [head, ...tail] = text.split(/\s+/)
  const action = head.toLowerCase()
  if (action === 'write') {
    const content = tail.join(' ').trim()
    if (!content) return null
    return { toolName: 'NoteWrite', input: { content, sessionId } }
  }
  if (action === 'read') return { toolName: 'NoteRead', input: { sessionId } }

  return { toolName: 'NoteWrite', input: { content: text, sessionId } }
}

export function parseCheckpointCommand(args, sessionId = 'current') {
  const text = String(args || '').trim()
  const [head, ...tail] = text.split(/\s+/).filter(Boolean)
  const action = (head || 'save').toLowerCase()

  if (action === 'load') {
    return { toolName: 'CheckpointLoad', input: { sessionId: tail[0] || sessionId } }
  }

  if (action === 'save') {
    const activeIntent = tail.join(' ').trim() || 'Manual TUI checkpoint'
    return {
      toolName: 'CheckpointSave',
      input: {
        sessionId,
        activeIntent,
        nextAction: 'Continue from the current TUI session.',
      },
    }
  }

  return null
}

export function parseWorkflowCommand(args) {
  const text = String(args || '').trim()
  const [head, ...tail] = text.split(/\s+/).filter(Boolean)
  const action = (head || 'status').toLowerCase()

  if (action === 'run') {
    const script = tail.join(' ').trim()
    if (!script) return null
    return { action: 'run', name: script.slice(0, 80), script }
  }

  if (['status', 'wait', 'cancel'].includes(action)) {
    const runId = tail.shift()
    if (!runId) return null
    const timeoutIndex = tail.indexOf('--timeout')
    const timeout = timeoutIndex >= 0 ? Number(tail[timeoutIndex + 1]) : undefined
    return {
      action,
      run_id: runId,
      ...(Number.isFinite(timeout) && timeout > 0 ? { timeout_ms: timeout } : {}),
    }
  }

  return null
}

export function parseCoordinatorCommand(args, sessionId = 'current') {
  const tokens = tokenizeArgs(args)
  if (!tokens.length) return null

  const task = { readOnly: true }
  const input = { tasks: [task], sessionId }
  const prompt = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === '--arbitrate') {
      input.arbitrate = true
    } else if (token === '--no-arbitrate') {
      input.arbitrate = false
    } else if (token === '--auto-route' || token === '--autoroute') {
      input.autoRoute = true
    } else if (token === '--no-auto-route' || token === '--no-autoroute') {
      input.autoRoute = false
    } else if (token === '--read-only' || token === '--readonly') {
      task.readOnly = true
    } else if (token === '--write') {
      task.readOnly = false
    } else if (token === '--agent' || token === '--agent-type') {
      const value = tokens[++i]
      if (!value) return null
      task.agentType = value
    } else if (token === '--tier') {
      const value = tokens[++i]
      if (!value) return null
      task.tier = value
    } else if (token === '--model') {
      const value = tokens[++i]
      if (!value) return null
      task.model = value
    } else if (token === '--description' || token === '--desc') {
      const value = tokens[++i]
      if (!value) return null
      task.description = value
    } else if (token === '--max-turns') {
      const value = Number(tokens[++i])
      if (!Number.isInteger(value) || value <= 0) return null
      task.maxTurns = value
    } else if (token.startsWith('--')) {
      return null
    } else {
      prompt.push(token)
    }
  }

  const promptText = prompt.join(' ').trim()
  if (!promptText) return null
  task.prompt = promptText
  if (!task.description) task.description = promptText.slice(0, 80)
  input.task = promptText
  return input
}

export function parseSkillCommand(args) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
  const action = (parts.shift() || 'list').toLowerCase()
  if (['list', 'search'].includes(action)) return { action, query: parts.join(' ').trim() }

  if (action === 'run') {
    const skill = parts.shift()
    if (!skill) return null
    return { action: 'run', skill, args: parts.join(' ').trim() }
  }

  return { action: 'run', skill: action, args: parts.join(' ').trim() }
}

export function parseMcpCommand(args) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
  const action = (parts.shift() || 'status').toLowerCase()
  if (['status', 'tools'].includes(action)) return { action, server: parts.shift() || null }
  if (['connect', 'disconnect'].includes(action)) {
    const server = parts.shift()
    if (!server) return null
    return { action, server }
  }
  return null
}

export function parseWorktreeCommand(args, sessionId = 'current') {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
  const action = (parts.shift() || 'list').toLowerCase()
  if (action === 'list') return { action }
  if (action === 'get') {
    const id = parts.shift()
    if (!id) return null
    return { action, id }
  }
  if (action === 'session') return { action, sessionId: parts.shift() || sessionId }
  return null
}

export function parseLspCommand(args) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
  const action = (parts.shift() || 'diagnostics').toLowerCase()
  if (!['diagnostics', 'definitions', 'references', 'hover'].includes(action)) return null
  const file = parts.shift()
  if (!file) return null
  const line = Number(parts.shift())
  const column = Number(parts.shift())
  return {
    action,
    file,
    ...(Number.isFinite(line) && line > 0 ? { line } : {}),
    ...(Number.isFinite(column) && column > 0 ? { column } : {}),
  }
}

export function parseWatchCommand(args) {
  const tokens = tokenizeArgs(args)
  const action = (tokens.shift() || 'status').toLowerCase()
  if (['status', 'start', 'stop', 'changes', 'files'].includes(action)) {
    const limitFlagIndex = tokens.findIndex(token => token === '--limit')
    let limit
    if (limitFlagIndex >= 0) {
      limit = Number(tokens[limitFlagIndex + 1])
      tokens.splice(limitFlagIndex, 2)
    } else if ((action === 'changes' || action === 'files') && tokens.length === 1 && /^\d+$/.test(tokens[0])) {
      limit = Number(tokens.shift())
    }
    return {
      action,
      paths: tokens,
      ...(Number.isFinite(limit) && limit > 0 ? { limit: Math.min(100, Math.floor(limit)) } : {}),
    }
  }
  return null
}

export function renderWatchStatus(watcher, changes = [], cwd = process.cwd()) {
  if (!watcher || !watcher._running) return 'Workspace watcher is stopped. Use /watch start [path] to begin tracking file changes.'
  const recent = changes.slice(-5).reverse().map(change => renderWatchChange(change, cwd))
  return [
    'Workspace watcher is running.',
    `Roots: ${watcher.watchers?.size || 0}`,
    `Tracked files: ${watcher.files?.size || watcher.getFiles?.().length || 0}`,
    ...(recent.length ? ['', 'Recent changes:', ...recent] : ['', 'No file changes recorded yet.']),
  ].join('\n')
}

export function renderWatchChanges(changes = [], cwd = process.cwd(), limit = 10) {
  const recent = changes.slice(-limit).reverse()
  if (!recent.length) return 'No file changes recorded yet.'
  return recent.map(change => renderWatchChange(change, cwd)).join('\n')
}

export function renderWatchFiles(watcher, cwd = process.cwd(), limit = 40) {
  if (!watcher || !watcher._running) return 'Workspace watcher is stopped.'
  const files = watcher.getFiles?.() || []
  if (!files.length) return 'No tracked files.'
  const rendered = files.slice(0, limit).map(file => relative(cwd, file).replaceAll('\\', '/'))
  const remaining = files.length - rendered.length
  return rendered.join('\n') + (remaining > 0 ? `\n... ${remaining} more files` : '')
}

function renderWatchChange(change, cwd) {
  const rel = (change.relativePath || relative(cwd, change.path || '')).replaceAll('\\', '/')
  const type = String(change.type || 'change').padEnd(6)
  const size = Number.isFinite(change.size) ? ` ${change.size}b` : ''
  return `${type} ${rel}${size}`.trimEnd()
}

export function parseVoiceCommand(args) {
  const tokens = tokenizeArgs(args)
  const action = (tokens[0] || 'status').toLowerCase()
  if (!tokens.length || ['status', 'help'].includes(action)) return { action: 'status' }
  if (!['transcribe', 'file'].includes(action)) return null
  tokens.shift()

  let submit = false
  let language = null
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === '--submit') {
      submit = true
      tokens.splice(i, 1)
      i--
      continue
    }
    if (token === '--lang' || token === '--language') {
      language = tokens[i + 1] || null
      tokens.splice(i, 2)
      i--
      continue
    }
  }

  const audioPath = tokens.join(' ').trim()
  if (!audioPath) return null
  return { action: 'transcribe', audioPath, submit, ...(language ? { language } : {}) }
}

export function parsePermissionCommand(args) {
  const tokens = tokenizeArgs(args)
  const action = (tokens.shift() || 'list').toLowerCase()

  if (['list', 'rules'].includes(action)) {
    const scope = takePermissionScope(tokens)
    return { action: 'list', ...(scope ? { scope } : {}) }
  }

  if (['add', 'set', 'update', 'edit'].includes(action)) {
    const scope = takePermissionScope(tokens) || 'project'

    const tool = normalizePermissionTool(tokens.shift())
    if (!tool) return null

    let ruleAction = 'allow'
    const last = tokens.at(-1)?.toLowerCase()
    if (PERMISSION_ACTIONS.has(last)) ruleAction = tokens.pop().toLowerCase()

    const pattern = tokens.join(' ').trim()
    if (!pattern) return null
    return { action: action === 'add' ? 'add' : 'set', tool, pattern, ruleAction, scope }
  }

  if (['delete', 'remove', 'rm'].includes(action)) {
    const scope = takePermissionScope(tokens) || 'project'
    const tool = normalizePermissionTool(tokens.shift())
    if (!tool) return null
    const pattern = tokens.join(' ').trim() || '*'
    return { action: 'delete', tool, pattern, scope }
  }

  const mode = permissionModeFromString(action)
  if (PERMISSION_MODES.has(mode) && (mode !== 'default' || action === 'default')) return { action: 'mode', mode }
  return null
}

function takePermissionScope(tokens) {
  const scopeIndex = tokens.findIndex(token => token === '--global' || token === '--project')
  if (scopeIndex < 0) return null
  const scope = tokens[scopeIndex] === '--global' ? 'global' : 'project'
  tokens.splice(scopeIndex, 1)
  return scope
}

export function applyPermissionRuleConfig(config = {}, { tool, pattern, ruleAction }) {
  const next = clonePlainObject(config)
  if (!next.permission || typeof next.permission !== 'object' || Array.isArray(next.permission)) next.permission = {}
  const permission = next.permission
  if (!permission[tool] || typeof permission[tool] !== 'object' || Array.isArray(permission[tool])) permission[tool] = {}
  permission[tool][pattern] = ruleAction
  return next
}

export function deletePermissionRuleConfig(config = {}, { tool, pattern }) {
  const next = clonePlainObject(config)
  const permission = next.permission
  if (!permission || typeof permission !== 'object' || Array.isArray(permission)) return { config: next, removed: false }

  const value = permission[tool]
  if (typeof value === 'string') {
    if (pattern !== '*') return { config: next, removed: false }
    delete permission[tool]
    return { config: next, removed: true }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !(pattern in value)) return { config: next, removed: false }
  delete value[pattern]
  if (Object.keys(value).length === 0) delete permission[tool]
  return { config: next, removed: true }
}

export function renderPermissionRules(permissionConfig = {}) {
  const rows = []
  if (typeof permissionConfig === 'string') rows.push(`*`.padEnd(18) + `*`.padEnd(32) + permissionConfig)
  else if (permissionConfig && typeof permissionConfig === 'object') {
    for (const [tool, value] of Object.entries(permissionConfig)) {
      if (typeof value === 'string') rows.push(`${tool}`.padEnd(18) + `*`.padEnd(32) + value)
      else if (value && typeof value === 'object') {
        for (const [pattern, action] of Object.entries(value)) rows.push(`${tool}`.padEnd(18) + `${pattern}`.padEnd(32) + action)
      }
    }
  }
  return rows.length ? rows.join('\n') : 'No configured permission rules.'
}

function tokenizeArgs(text) {
  const source = String(text || '')
  const tokens = []
  let current = ''
  let quote = null
  let escaped = false
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\') {
      const next = source[i + 1]
      if (next && (next === '\\' || next === '"' || next === "'" || /\s/.test(next))) {
        escaped = true
      } else {
        current += ch
      }
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current) tokens.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current) tokens.push(current)
  return tokens
}

function normalizePermissionTool(tool) {
  const value = String(tool || '').trim()
  if (!value) return ''
  if (value === 'external_directory' || value === 'edit') return value
  return value.toLowerCase()
}

function clonePlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? JSON.parse(JSON.stringify(value)) : {}
}

export async function loadJsonConfig(configPath) {
  try {
    const raw = await readFile(configPath, 'utf-8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Config file must contain a JSON object')
    return parsed
  } catch (err) {
    if (err?.code === 'ENOENT') return {}
    if (err instanceof SyntaxError) throw new Error(`Failed to parse config file ${configPath}: ${err.message}`, { cause: err })
    throw err
  }
}

export function permissionConfigPath(cwd, scope = 'project') {
  if (scope === 'global') return resolve(process.env.HOME || process.env.USERPROFILE || homedir(), '.config', 'cc', 'cc.json')
  return resolve(cwd, '.cc', 'cc.json')
}

export function renderMcpStatus(status) {
  const entries = Object.entries(status || {})
  if (entries.length === 0) return 'No MCP servers configured.'
  return entries.map(([name, item]) => {
    const state = item.status || 'unknown'
    const type = item.type || 'unknown'
    const tools = item.toolCount || 0
    const error = item.error ? `  ${item.error}` : ''
    return `${name.padEnd(22)} ${state.padEnd(13)} ${type.padEnd(8)} tools:${String(tools).padEnd(3)}${error}`.trimEnd()
  }).join('\n')
}

export function renderWorktrees(worktrees) {
  if (!worktrees?.length) return 'No managed worktrees.'
  return worktrees.map(info => {
    const exists = info.exists === false ? 'missing' : 'ok'
    const session = info.sessionId || '-'
    return `${info.id.padEnd(22)} ${exists.padEnd(8)} ${String(info.branch || '').padEnd(24)} ${session.padEnd(16)} ${info.path}`.trimEnd()
  }).join('\n')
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
        case 'reset': return await this.clear()
        case 'new':
        case 'restart': return this.newSession()
        case 'sessions': return this.sessions()
        case 'resume': return this.resume(argText)
        case 'continue': return this.continueLatest()
        case 'save': return await this.save()
        case 'rename': return this.rename(argText)
        case 'export': return await this.export(argText)
        case 'model': return this.model(argText)
        case 'models':
        case 'providers': return this.providers()
        case 'provider': return this.provider()
        case 'mode': return this.mode(argText)
        case 'permissions':
        case 'permission': return await this.permissions(argText)
        case 'status': return this.status()
        case 'tools': return this.tools(argText)
        case 'context': return this.context()
        case 'cost':
        case 'stats':
        case 'usage': return this.cost()
        case 'compact':
        case 'summarize': return await this.compact()
        case 'think':
        case 'thinking': return this.think(argText)
        case 'plan': return this.plan()
        case 'memory': return await this.memory()
        case 'recall': return await this.recall(argText)
        case 'dream': return await this.dream()
        case 'distill': return await this.distill()
        case 'compose': return await this.compose(argText)
        case 'goal': return await this.goal(argText)
        case 'coordinator':
        case 'coord': return await this.coordinator(argText)
        case 'agents': return this.agents()
        case 'skill':
        case 'skills': return await this.skill(argText)
        case 'actor':
        case 'actors': return await this.actor(argText)
        case 'task':
        case 'tasks': return await this.task(argText)
        case 'note':
        case 'notes': return await this.note(argText)
        case 'checkpoint':
        case 'checkpoints': return await this.checkpoint(argText)
        case 'workflow':
        case 'workflows': return await this.workflow(argText)
        case 'lsp': return await this.lsp(argText)
        case 'watch':
        case 'watcher': return await this.watch(argText)
        case 'voice': return await this.voice(argText)
        case 'mcp': return await this.mcp(argText)
        case 'plugin':
        case 'plugins': return await this.plugins(argText)
        case 'worktree':
        case 'worktrees': return await this.worktree(argText)
        case 'diff': return await this.diff(argText)
        case 'copy': return this.copy()
        case 'branch': return await this.branch()
        case 'rewind':
        case 'undo': return await this.rewind(argText)
        case 'redo': return this.redo()
        case 'review': return await this.review(argText)
        case 'init': return await this.init()
        case 'config': return this.config()
        case 'theme':
        case 'themes': return this.theme(argText)
        case 'vim': return this.vim()
        case 'history': return this.history()
        case 'delete': return await this.delete(argText)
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

  async clear() {
    this.app.clearMessages()
    this.runtime.getEngine().clear()
    await this.runtime.persist()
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

  async resume(sessionId) {
    if (!sessionId) {
      if (typeof this.app.openSessionPicker === 'function') {
        const picked = await this.app.openSessionPicker()
        if (!picked) return
        sessionId = picked
      } else {
        this.app.addMessage('assistant', 'Usage: /resume <session-id>', { kind: 'session' })
        return
      }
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

  async save() {
    await this.runtime.persist()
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
    const out = path ? resolve(this.runtime.cwd, path) : resolve(this.runtime.cwd, `.chovy-session-${this.runtime.currentSession.id.slice(0, 8)}.json`)
    if (!checkPathSafety(out, this.runtime.cwd).safe) {
      throw new Error(`Export path must stay within the workspace: ${out}`)
    }
    await atomicWriteFile(out, JSON.stringify(data, null, 2), 'utf-8')
    this.app.addMessage('system', `Exported: ${out}`, { kind: 'session' })
  }

  async model(name) {
    if (!name) {
      // Phase 4b：React 层支持交互式模型选择器；旧 TUI 回退文本展示。
      if (typeof this.app.openModelPicker === 'function') {
        const picked = await this.app.openModelPicker()
        if (picked) {
          const resolved = this.runtime.setModel(picked)
          this.app.addMessage('system', `Model changed to ${resolved.model}`, { kind: 'model' })
        }
        return
      }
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

  async permissions(args) {
    const parsed = parsePermissionCommand(args)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /permissions [mode|list [--project|--global]|add|set <tool> <pattern> [allow|ask|deny] [--global]|delete <tool> <pattern> [--global]]', { kind: 'settings' })
      return
    }

    if (parsed.action === 'list') {
      const sourceConfig = parsed.scope
        ? await loadJsonConfig(permissionConfigPath(this.runtime.cwd, parsed.scope))
        : { permission: this.runtime.config?.permission }
      const scopeLabel = parsed.scope ? `${parsed.scope} config` : 'effective runtime config'
      this.app.addMessage('assistant', [
        `Permission mode: ${this.runtime.permissionMode}`,
        'Available modes: default, auto, acceptEdits, dontAsk, bypassPermissions',
        '',
        `Configured rules (${scopeLabel}):`,
        renderPermissionRules(sourceConfig.permission),
        '',
        'Usage: /permissions add <tool> <pattern> [allow|ask|deny] [--global]',
        '       /permissions set <tool> <pattern> [allow|ask|deny] [--global]',
        '       /permissions delete <tool> <pattern> [--global]',
      ].join('\n'), { kind: 'settings' })
      return
    }

    if (parsed.action === 'mode') {
      this.runtime.setPermissionMode(parsed.mode)
      this.app.addMessage('system', `Permission mode: ${this.runtime.permissionMode}`, { kind: 'settings' })
      return
    }

    const configPath = permissionConfigPath(this.runtime.cwd, parsed.scope)
    const config = await loadJsonConfig(configPath)
    let nextConfig
    if (parsed.action === 'delete') {
      const deleted = deletePermissionRuleConfig(config, parsed)
      if (!deleted.removed) {
        this.app.addMessage('assistant', `Permission rule not found (${parsed.scope}): ${parsed.tool} ${parsed.pattern}`, { kind: 'settings' })
        return
      }
      nextConfig = deleted.config
    } else {
      nextConfig = applyPermissionRuleConfig(config, parsed)
    }
    await mkdir(dirname(configPath), { recursive: true })
    await atomicWriteFile(configPath, JSON.stringify(nextConfig, null, 2), 'utf-8')
    const runtimeConfig = parsed.action === 'delete'
      ? deletePermissionRuleConfig({ permission: this.runtime.config?.permission }, parsed).config
      : applyPermissionRuleConfig({ permission: this.runtime.config?.permission }, parsed)
    this.runtime.updatePermissionConfig?.(runtimeConfig.permission)
    this.app.addMessage('system', parsed.action === 'delete'
      ? `Permission rule deleted (${parsed.scope}): ${parsed.tool} ${parsed.pattern}\n${configPath}`
      : `Permission rule ${parsed.action === 'set' ? 'updated' : 'added'} (${parsed.scope}): ${parsed.tool} ${parsed.pattern} -> ${parsed.ruleAction}\n${configPath}`, { kind: 'settings' })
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

  tools(args = '') {
    const qe = this.runtime.getEngine()
    const selector = String(args || '').trim()
    if (selector) {
      this.app.addMessage('assistant', renderToolActivityDetail(this.app.toolEvents, selector), { kind: 'tools' })
      return
    }

    const tools = [...qe.tools].sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || a.name.localeCompare(b.name))
    const rows = tools.map(tool => {
      const readonly = tool.isReadOnly?.({}) ? 'read' : 'write'
      const category = tool.category || 'other'
      const hint = tool.searchHint ? ` - ${tool.searchHint}` : ''
      return `${tool.name.padEnd(18)} ${category.padEnd(7)} ${readonly}${hint}`
    })
    const recent = renderRecentToolActivity(this.app.toolEvents)
    this.app.addMessage('assistant', [
      `Active tools: ${tools.length}`,
      `mode: ${this.runtime.currentMode}`,
      `permission: ${this.runtime.permissionMode}`,
      '',
      ...rows,
      ...(recent.length ? ['', 'Recent tool activity:', ...recent, '', 'Use /tools last or /tools <id> for details.'] : []),
    ].join('\n'), { kind: 'tools' })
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
    await this.runtime.persist()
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
    const args = this._currentPayload?.args || []
    if (args[0] === 'write' && args.length > 1) {
      const text = args.slice(1).join(' ')
      const { MemoryManager } = await import('../../memory/MemoryManager.mjs')
      const manager = new MemoryManager(this.runtime.cwd)
      await manager.writeMemory(text)
      manager.close?.()
      this.app.addMessage('assistant', 'Memory saved.', { kind: 'memory' })
      return
    }
    const manager = getMemoryManager(resolve(this.runtime.cwd, '.chovy', 'memory'))
    const context = await manager.loadContext(this.runtime.cwd)
    this.app.addMessage('assistant', context || 'No memory context found.', { kind: 'memory' })
  }

  async recall(query) {
    if (!query) {
      this.app.addMessage('assistant', 'Usage: /recall <query>', { kind: 'memory' })
      return
    }
    const { recallMemories } = await import('../../memory/MemoryRecall.mjs')
    const matches = await recallMemories(query, resolve(this.runtime.cwd, '.chovy', 'memory'), { limit: 8 })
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
    // D1 修复：此前 TUI 路径 new ComposeRun() 不传 implementStep，导致 spec/plan/verify
    // 真实跑但 implement 阶段是占位符（agent 从不真正写代码），却对用户显示 "Compose complete"。
    // 现在接通 createAgentImplementer（与 REPL 路径一致），让 implement 真实执行。
    const implementStep = createAgentImplementer({
      cwd: this.runtime.cwd,
      provider: this.runtime.resolved?.provider,
      providerKey: this.runtime.resolved?.providerKey,
      model: this.runtime.resolved?.model,
      permissionCtx: this.runtime.permissionCtx,
      // D8 修复：TUIRuntime 没有 runtimeConfig 属性，正确引用是 config。
      config: this.runtime.config,
    })
    const result = await compose(task, {
      cwd: this.runtime.cwd,
      providerKey: this.runtime.resolved?.providerKey,
      model: this.runtime.resolved?.model,
      implementStep,
    })
    const ok = result.verdict && result.verdict.ok
    this.app.addMessage('assistant', `Compose ${ok ? 'PASS' : 'FAIL'} | ${result.dir}\n\n${JSON.stringify(result, null, 2)}`, { kind: 'compose' })
    if (ok) this.app.markSuccess('Compose complete')
    else this.app.addMessage('assistant', 'Compose verification did not pass; see artifacts above.', { kind: 'compose' })
  }

  async coordinator(args) {
    const input = parseCoordinatorCommand(args, this.runtime.currentSession?.id)
    if (!input) {
      this.app.addMessage('assistant', 'Usage: /coordinator <task> [--write] [--agent <type>] [--tier <tier>] [--model <model>] [--max-turns <n>] [--arbitrate|--no-arbitrate] [--auto-route|--no-auto-route]', { kind: 'worker' })
      return
    }

    await this._callRuntimeTool('Coordinator', input, {
      kind: 'worker',
      label: 'Coordinator dispatch',
      autoApprove: true,
    })
  }

  /**
   * /goal — 反应式目标条件管理（P0-2 修复）。
   * QueryEngine 已有 setGoal/getGoal/clearGoal，goal_continue 事件已订阅，
   * 但此前 TUI 无命令入口，整个目标驱动循环对用户封闭。现在接通。
   *
   * 用法：
   *   /goal <condition>   设定目标条件（每轮 LLM 产出后引擎自动检查是否达成）
   *   /goal               查看当前目标
   *   /goal off           清除目标
   */
  async goal(args) {
    const qe = this.runtime.getEngine()
    const text = String(args || '').trim()
    if (text === 'off' || text === 'clear' || text === 'stop') {
      qe.clearGoal()
      await this.runtime.persist()
      this.app.addMessage('system', 'Goal cleared. The agent will no longer auto-continue toward a goal.', { kind: 'workflow' })
      this.app.markSuccess('Goal cleared')
      return
    }
    if (!text) {
      const goal = qe.getGoal()
      if (!goal) {
        this.app.addMessage('assistant', [
          'No active goal.',
          '',
          'Usage: /goal <condition>   set a reactive goal the agent works toward',
          '       /goal off            clear the current goal',
          '',
          'Example: /goal all tests pass and lint is clean',
        ].join('\n'), { kind: 'workflow' })
        return
      }
      this.app.addMessage('assistant', [
        `Active goal: ${goal.condition}`,
        `Auto-continue reactions: ${goal.react || 0}`,
        '',
        'Use /goal off to clear.',
      ].join('\n'), { kind: 'workflow' })
      return
    }
    qe.setGoal(text)
    await this.runtime.persist()
    this.app.addMessage('system', [
      `Goal set: ${text}`,
      'The agent will auto-continue until this condition is met.',
      'Use /goal to check progress or /goal off to cancel.',
    ].join('\n'), { kind: 'workflow' })
    this.app.markSuccess('Goal set')
  }

  agents() {
    const agents = getActiveAgents(this.runtime.cwd).filter(agent => !agent.hidden)
    const rows = agents.map(agent => {
      const type = agent.agentType || agent.name
      const mode = agent.background ? 'background' : (agent.mode || 'agent')
      const source = agent.source || 'builtin'
      const summary = agent.whenToUse || agent.description || ''
      return `${type.padEnd(20)} ${mode.padEnd(12)} ${source.padEnd(10)} ${summary}`.trimEnd()
    })
    this.app.addMessage('assistant', rows.length ? rows.join('\n') : 'No agents available.', { kind: 'agents' })
  }

  async skill(args) {
    const parsed = parseSkillCommand(args)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /skill [list|search <query>|run <name> [args]]', { kind: 'skill' })
      return
    }

    if (parsed.action === 'list' || parsed.action === 'search') {
      const registry = new SkillRegistry(this.runtime.cwd)
      registry.load()
      const skills = parsed.action === 'search' && parsed.query ? registry.search(parsed.query) : registry.list()
      const rows = skills.map(skill => {
        const aliases = skill.aliases?.length ? `/${skill.aliases.join(',/')}` : ''
        const source = skill.source || 'bundled'
        const mode = skill.context === 'fork' ? `fork:${skill.agent || 'agent'}` : 'inline'
        return `/${skill.name}${aliases}`.padEnd(22) + `${mode.padEnd(18)} ${source.padEnd(14)} ${skill.description || skill.whenToUse || ''}`.trimEnd()
      })
      this.app.addMessage('assistant', rows.length ? rows.join('\n') : 'No skills found.', { kind: 'skill' })
      return
    }

    await this._callRuntimeTool('Skill', { skill: parsed.skill, args: parsed.args }, {
      kind: 'skill',
      label: `Skill ${parsed.skill}`,
      autoApprove: true,
    })
  }

  async plugins(args = '') {
    const pluginRuntime = this.runtime.pluginRuntime || new TUIPluginRuntime({ cwd: this.runtime.cwd })
    this.runtime.pluginRuntime = pluginRuntime
    const summary = await pluginRuntime.load()
    for (const section of pluginRuntime.buildSidebarSections(summary)) {
      this.app.appendSidebarSection?.(section)
    }

    const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
    const action = (parts.shift() || 'status').toLowerCase()

    if (action === 'status' || action === 'list') {
      this.app.addMessage('assistant', renderPluginRuntimeSummary(summary), { kind: 'plugin' })
      if (summary.errors.length) this.app.markError?.('Plugin runtime loaded with warnings')
      else this.app.markSuccess?.(`Plugins ready: ${summary.pluginCount}`)
      return
    }

    if (action === 'actions') {
      this.app.addMessage('assistant', renderPluginActions(pluginRuntime.listActions()), { kind: 'plugin' })
      return
    }

    if (action === 'run' || action === 'action') {
      const id = parts.shift()
      if (!id) {
        this.app.addMessage('assistant', 'Usage: /plugin run <plugin.action> [args]', { kind: 'plugin' })
        return
      }
      const result = await pluginRuntime.runAction(id, parts.join(' '), { runtime: this.runtime })
      this.app.addMessage('assistant', result || `Plugin action completed: ${id}`, { kind: 'plugin' })
      this.app.markSuccess?.(`Plugin action completed: ${id}`)
      return
    }

    this.app.addMessage('assistant', 'Usage: /plugin [status|actions|run <plugin.action> [args]]', { kind: 'plugin' })
  }

  async mcp(args) {
    const parsed = parseMcpCommand(args)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /mcp [status|tools|connect <server>|disconnect <server>]', { kind: 'mcp' })
      return
    }

    this.runtime._loadMCPConfig?.()
    const manager = this.runtime.mcpManager
    if (!manager) throw new Error('MCP manager is not available')

    if (parsed.action === 'connect') {
      this.app.startActivity(`Connecting MCP ${parsed.server}`)
      await manager.connect(parsed.server)
      this.runtime.refreshTools?.()
      const status = manager.getServerStatus(parsed.server)
      this.app.addMessage('assistant', renderMcpStatus({ [parsed.server]: status }), { kind: 'mcp' })
      if (status.status === 'connected') this.app.markSuccess(`MCP connected: ${parsed.server}`)
      else this.app.markError(status.error || `MCP ${status.status}: ${parsed.server}`)
      return
    }

    if (parsed.action === 'disconnect') {
      await manager.disconnect(parsed.server)
      this.runtime.refreshTools?.()
      this.app.addMessage('assistant', `Disconnected MCP server: ${parsed.server}`, { kind: 'mcp' })
      this.app.markSuccess(`MCP disconnected: ${parsed.server}`)
      return
    }

    if (parsed.action === 'tools') {
      const tools = manager.getAllTools().filter(tool => !parsed.server || tool.mcpInfo?.serverName === parsed.server)
      const rows = tools.map(tool => {
        const mode = tool.isReadOnly?.({}) ? 'read' : (tool.isDestructive?.({}) ? 'danger' : 'write')
        return `${tool.name.padEnd(32)} ${mode.padEnd(7)} ${tool.description || ''}`.trimEnd()
      })
      this.app.addMessage('assistant', rows.length ? rows.join('\n') : 'No connected MCP tools.', { kind: 'mcp' })
      return
    }

    const status = manager.getStatus()
    this.app.addMessage('assistant', renderMcpStatus(status), { kind: 'mcp' })
  }

  async worktree(args) {
    const parsed = parseWorktreeCommand(args, this.runtime.currentSession?.id)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /worktree [list|get <id>|session [session-id]]', { kind: 'worktree' })
      return
    }

    const baseDir = resolve(this.runtime.cwd, '.cc', 'worktrees')
    const manager = new Worktree({ baseDir })
    if (parsed.action === 'get') {
      const info = await manager.getMetadata(parsed.id)
      this.app.addMessage('assistant', info ? renderWorktrees([info]) : `Worktree not found: ${parsed.id}`, { kind: 'worktree' })
      return
    }
    if (parsed.action === 'session') {
      if (!existsSync(baseDir)) {
        this.app.addMessage('assistant', `No worktree for session: ${parsed.sessionId}`, { kind: 'worktree' })
        return
      }
      const info = await manager.getBySession(parsed.sessionId)
      this.app.addMessage('assistant', info ? renderWorktrees([info]) : `No worktree for session: ${parsed.sessionId}`, { kind: 'worktree' })
      return
    }

    if (!existsSync(baseDir)) {
      this.app.addMessage('assistant', renderWorktrees([]), { kind: 'worktree' })
      return
    }
    const worktrees = await manager.list()
    this.app.addMessage('assistant', renderWorktrees(worktrees), { kind: 'worktree' })
  }

  async actor(args) {
    const op = parseActorCommand(args, this.runtime.currentSession?.id)
    if (!op) {
      this.app.addMessage('assistant', 'Usage: /actor [list|status <id>|get <id>|cancel <id>|spawn <agent> <task> [--background]]', { kind: 'worker' })
      return
    }

    await this._callRuntimeTool('Actor', { operation: op }, {
      kind: 'worker',
      label: `Actor ${op.action}`,
      autoApprove: true,
    })
  }

  async task(args) {
    const op = parseTaskCommand(args, this.runtime.currentSession?.id)
    if (!op) {
      this.app.addMessage('assistant', 'Usage: /task [list [--all]|create <summary>|start <id>|done <id>|block <id> [note]|get <id>|rename <id> <summary>]', { kind: 'task' })
      return
    }

    await this._callRuntimeTool('Task', { operation: op }, {
      kind: 'task',
      label: `Task ${op.action}`,
      autoApprove: true,
    })
  }

  async note(args) {
    const parsed = parseNoteCommand(args, this.runtime.currentSession?.id)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /note [read|write <text>]', { kind: 'note' })
      return
    }

    await this._callRuntimeTool(parsed.toolName, parsed.input, {
      kind: 'note',
      label: parsed.toolName === 'NoteRead' ? 'Note read' : 'Note write',
      autoApprove: true,
    })
  }

  async checkpoint(args) {
    const parsed = parseCheckpointCommand(args, this.runtime.currentSession?.id)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /checkpoint [save [summary]|load [session-id]]', { kind: 'checkpoint' })
      return
    }

    await this._callRuntimeTool(parsed.toolName, parsed.input, {
      kind: 'checkpoint',
      label: parsed.toolName === 'CheckpointLoad' ? 'Checkpoint load' : 'Checkpoint save',
      autoApprove: true,
    })
  }

  async workflow(args) {
    const op = parseWorkflowCommand(args)
    if (!op) {
      this.app.addMessage('assistant', 'Usage: /workflow [run <task>|status <run-id>|wait <run-id> [--timeout ms]|cancel <run-id>]', { kind: 'workflow' })
      return
    }

    await this._callRuntimeTool('Workflow', { operation: op }, {
      kind: 'workflow',
      label: `Workflow ${op.action}`,
      autoApprove: true,
    })
  }

  async lsp(args) {
    const input = parseLspCommand(args)
    if (!input) {
      this.app.addMessage('assistant', 'Usage: /lsp [diagnostics|definitions|references|hover] <file> [line] [column]', { kind: 'lsp' })
      return
    }

    await this._callRuntimeTool('LSP', input, {
      kind: 'lsp',
      label: `LSP ${input.action}`,
    })
  }

  async watch(args) {
    const parsed = parseWatchCommand(args)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /watch [status|start [path...]|stop|changes [limit]|files [limit]]', { kind: 'watch' })
      return
    }

    if (parsed.action === 'start') {
      const paths = parsed.paths.length ? parsed.paths : ['.']
      const roots = []
      for (const item of paths) {
        const target = resolve(this.runtime.cwd, item)
        const safety = checkPathSafety(target, this.runtime.cwd)
        if (!safety.safe) {
          this.app.markError(safety.message || 'Watch path is not safe')
          this.app.addMessage('assistant', safety.message || 'Watch path is not safe', { kind: 'watch' })
          return
        }
        let info
        try {
          info = await stat(target)
        } catch (err) {
          this.app.markError(`Watch path not found: ${target}`)
          this.app.addMessage('assistant', `Watch path not found: ${target}`, { kind: 'watch' })
          return
        }
        if (!info.isDirectory()) {
          this.app.addMessage('assistant', `Watch path must be a directory: ${target}`, { kind: 'watch' })
          return
        }
        roots.push(target)
      }

      const watcher = this._ensureFileWatcher()
      await watcher.start(roots)
      const rootList = roots.map(path => relative(this.runtime.cwd, path).replaceAll('\\', '/') || '.').join(', ')
      this.app.addMessage('system', `Workspace watcher started: ${rootList}`, { kind: 'watch' })
      this.app.markSuccess('Workspace watcher started')
      return
    }

    if (parsed.action === 'stop') {
      if (!this.runtime.fileWatcher) {
        this.app.addMessage('assistant', 'Workspace watcher is already stopped.', { kind: 'watch' })
        return
      }
      await this.runtime.fileWatcher.stop()
      this.app.addMessage('system', 'Workspace watcher stopped.', { kind: 'watch' })
      this.app.markSuccess('Workspace watcher stopped')
      return
    }

    if (parsed.action === 'changes') {
      this.app.addMessage('assistant', renderWatchChanges(this.runtime.watchChanges || [], this.runtime.cwd, parsed.limit || 10), { kind: 'watch' })
      return
    }

    if (parsed.action === 'files') {
      this.app.addMessage('assistant', renderWatchFiles(this.runtime.fileWatcher, this.runtime.cwd, parsed.limit || 40), { kind: 'watch' })
      return
    }

    this.app.addMessage('assistant', renderWatchStatus(this.runtime.fileWatcher, this.runtime.watchChanges || [], this.runtime.cwd), { kind: 'watch' })
  }

  _ensureFileWatcher() {
    if (this.runtime.fileWatcher) return this.runtime.fileWatcher
    const watcher = this.runtime.createFileWatcher?.({ cwd: this.runtime.cwd }) || new FileWatcher({ cwd: this.runtime.cwd })
    this.runtime.watchChanges = this.runtime.watchChanges || []
    watcher.on('change', event => {
      this.runtime.watchChanges.push(event)
      if (this.runtime.watchChanges.length > 100) this.runtime.watchChanges.splice(0, this.runtime.watchChanges.length - 100)
      this.app.updateMetrics?.({ lastEvent: `File ${event.type}: ${event.relativePath || event.path}` })
    })
    watcher.on('watcherError', event => {
      this.runtime.watchChanges.push({ type: 'error', path: event.path, relativePath: relative(this.runtime.cwd, event.path || '').replaceAll('\\', '/'), timestamp: Date.now(), message: event.message })
      if (this.runtime.watchChanges.length > 100) this.runtime.watchChanges.splice(0, this.runtime.watchChanges.length - 100)
      this.app.markError?.(event.message)
    })
    this.runtime.fileWatcher = watcher
    return watcher
  }

  async voice(args) {
    const parsed = parseVoiceCommand(args)
    if (!parsed) {
      this.app.addMessage('assistant', 'Usage: /voice transcribe <audio-file> [--lang <code>] [--submit]', { kind: 'voice' })
      return
    }
    if (parsed.action === 'status') {
      this.app.addMessage('assistant', 'Voice file transcription is available with /voice transcribe <audio-file> [--lang <code>] [--submit]. Real-time microphone dictation is not enabled in this TUI build.', { kind: 'voice' })
      return
    }

    const audioPath = resolve(this.runtime.cwd, parsed.audioPath)
    const safety = checkPathSafety(audioPath, this.runtime.cwd)
    if (!safety.safe) {
      this.app.markError(safety.message || 'Audio path is not safe')
      this.app.addMessage('assistant', safety.message || 'Audio path is not safe', { kind: 'voice' })
      return
    }
    const ext = extname(audioPath).toLowerCase()
    if (!AUDIO_EXTENSIONS.has(ext)) {
      this.app.addMessage('assistant', `Unsupported audio file type: ${ext || '(none)'}`, { kind: 'voice' })
      return
    }

    const eventId = this.app.startTool('Voice transcribe', { name: 'VoiceInput', input: { audioPath, language: parsed.language || 'en', submit: parsed.submit } })
    try {
      const voice = this.runtime.voiceInput || new VoiceInput({ language: parsed.language || 'en' })
      const result = await voice.transcribe(audioPath)
      const text = String(result?.text || '').trim()
      this.app.finishTool('Voice transcribe complete', { id: eventId, name: 'VoiceInput', status: 'done', result: text })
      if (!text) {
        this.app.addMessage('assistant', 'Voice transcription returned no text.', { kind: 'voice' })
        this.app.markSuccess('Voice transcribe complete')
        return
      }
      if (parsed.submit) {
        this.app.addMessage('system', `Voice transcript submitted:\n${text}`, { kind: 'voice' })
        this.app.markSuccess('Voice transcript submitted')
        await this.runtime.handleSubmit(text)
        return
      }
      this.app.addMessage('assistant', text, { kind: 'voice' })
      this.app.markSuccess('Voice transcribe complete')
    } catch (err) {
      this.app.finishTool('Voice transcribe failed', { id: eventId, name: 'VoiceInput', status: 'failed', output: err.message })
      throw err
    }
  }

  async _callRuntimeTool(toolName, input, { kind = 'tool', label = toolName, autoApprove = false } = {}) {
    const qe = this.runtime.getEngine()
    const tool = qe.tools.find(t => t.name === toolName)
    if (!tool) throw new Error(`${toolName} tool is not available in the current mode`)

    const permission = await qe.permissionCtx.check(tool, input, { autoApprove })
    if (!permission.allowed) {
      const message = permission.message || permission.reason || 'Permission denied'
      this.app.markError(message)
      this.app.addMessage('system', `${toolName} denied\n${message}`, { kind })
      return null
    }

    const toolEventId = this.app.startTool(label, { name: toolName, input })
    let result
    try {
      result = await tool.call(input, {
        cwd: this.runtime.cwd,
        model: this.runtime.resolved.model,
        providerKey: this.runtime.resolved.providerKey,
        provider: this.runtime.resolved.provider,
        messages: qe.messages,
        sessionId: this.runtime.currentSession?.id,
        runtimeConfig: this.runtime.config,
        permissionCtx: qe.permissionCtx,
      })
    } catch (err) {
      this.app.finishTool(`${label} failed`, { id: toolEventId, name: toolName, status: 'failed', output: err.message })
      throw err
    }
    this.app.finishTool(result?.isError ? `${label} failed` : `${label} complete`, {
      id: toolEventId,
      name: toolName,
      status: result?.isError ? 'failed' : 'done',
      result: result?.output,
    })
    this.app.addMessage('assistant', result?.output || '(no output)', { kind: result?.isError ? 'error' : kind })
    if (result?.isError) this.app.markError(`${label} failed`)
    else this.app.markSuccess(`${label} complete`)
    return result
  }

  async diff(path) {
    const result = await runGitDiff(this.runtime.cwd, path)
    this.app.addMessage('assistant', formatGitDiffResult(result), { kind: 'git' })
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

  async branch() {
    await this.runtime.persist()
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

  async rewind(turn) {
    const target = Number(turn)
    if (!Number.isInteger(target) || target < 1) {
      this.app.addMessage('assistant', 'Usage: /rewind <turn-number>', { kind: 'history' })
      return
    }
    const messages = this.runtime.getEngine().messages
    const targetTurn = listEditableTurns(messages).find(item => item.num === target)
    if (!targetTurn) {
      this.app.addMessage('assistant', 'Turn not found. Use /history to inspect available turns.', { kind: 'history' })
      return
    }
    this.runtime.getEngine().messages = messages.slice(0, targetTurn.idx)
    await this.runtime.persist()
    this.app.addMessage('system', `Rewound before turn ${target}.`, { kind: 'history' })
  }

  redo() {
    this.app.addMessage('assistant', 'Redo is not available after the current rewind operation. Use /history to inspect the active conversation.', { kind: 'history' })
  }

  async review(path) {
    await this.runtime.handleSubmit(`Review git changes in ${path || '.'}. List files changed, identify bugs and risks first, then summarize suggested fixes.`)
  }

  async init() {
    const out = resolve(this.runtime.cwd, 'AGENTS.md')
    if (existsSync(out)) {
      this.app.addMessage('assistant', `Exists: ${out}`, { kind: 'settings' })
      return
    }
    await atomicWriteFile(out, ['# AGENTS.md', '', '## Project', '', '## Commands', '', '```bash', '# test', '# build', '```', ''].join('\n'), 'utf-8')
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

  async theme(name) {
    const available = this.app.getThemes?.() || ['terminal']
    if (!name) {
      // Phase 4b：React 层支持交互式主题选择器；旧 TUI 回退文本展示。
      if (typeof this.app.openThemePicker === 'function') {
        const picked = await this.app.openThemePicker()
        if (picked) {
          const applied = this.app.setTheme?.(picked)
          if (applied) this.app.addMessage('system', `Theme: ${applied}`, { kind: 'settings' })
        }
        return
      }
      this.app.addMessage('assistant', `Theme: ${this.app.theme || 'terminal'}\nAvailable: ${available.join(', ')}`, { kind: 'settings' })
      return
    }
    const applied = this.app.setTheme?.(name)
    if (!applied) {
      this.app.addMessage('assistant', `Unknown theme: ${name}\nAvailable: ${available.join(', ')}`, { kind: 'settings' })
      return
    }
    this.app.addMessage('system', `Theme: ${applied}`, { kind: 'settings' })
  }

  vim() {
    // Phase 4c：完整 vim 模态编辑未启用，但 readline/emacs 风格的行编辑快捷键全部可用。
    this.app.addMessage('assistant', [
      'Vim keybindings (modal editing) are not enabled in this build.',
      '',
      'Active line-editing shortcuts (readline/emacs style):',
      '  Ctrl+A / Home    move to line start',
      '  Ctrl+E / End     move to line end',
      '  Ctrl+B / Ctrl+F  move back / forward one char',
      '  Alt+B / Alt+F    move back / forward one word',
      '  Ctrl+W           delete word backward',
      '  Ctrl+U           delete to line start',
      '  Ctrl+K           delete to line end',
      '  Ctrl+J / Shift+Enter  insert newline (multi-line input)',
      '  Ctrl+L           clear screen',
      '',
      'Multi-line input is supported; Enter sends the prompt.',
    ].join('\n'), { kind: 'settings' })
  }

  history() {
    const engine = this.runtime.getEngine()
    const turns = listEditableTurns(engine.messages, 120)
    const lines = []
    if (engine.compactSummary) lines.push('[summary] Previous conversation compacted')
    for (const turn of turns) lines.push(`${turn.num}. You: ${turn.text}`)
    this.app.addMessage('assistant', lines.join('\n') || 'No history.', { kind: 'history' })
  }

  async delete(turn) {
    const target = Number(turn)
    if (!Number.isInteger(target) || target < 1 || !this.runtime.getEngine().deleteTurn(target)) {
      this.app.addMessage('assistant', 'Usage: /delete <turn-number>', { kind: 'history' })
    } else {
      await this.runtime.persist()
      this.app.addMessage('system', `Deleted turn ${target}`, { kind: 'history' })
    }
  }

  help() {
    // Phase 4b：React 层支持交互式帮助面板；旧 TUI 回退文本。
    if (typeof this.app.openHelp === 'function') {
      this.app.openHelp()
      return
    }
    this.app.addMessage('assistant', renderTUIHelp(), { kind: 'help' })
  }
}
