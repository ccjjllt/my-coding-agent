// ============================================================
// TUI SlashCommands - parse, register, suggest, execute
// ============================================================

import { BUILTIN_COMMANDS, createCommandIndex, normalizeCommandName } from './CommandCatalog.mjs'

export class SlashCommands {
  constructor(options = {}) {
    this.commands = new Map()
    this.aliases = new Map()
    this.registerBuiltins(options.commands || BUILTIN_COMMANDS)
  }

  registerBuiltins(commands = BUILTIN_COMMANDS) {
    for (const command of commands) {
      this.register(command.name, command.description, (args) => ({
        action: command.action || command.name,
        command: command.name,
        method: command.method,
        args,
      }), command.aliases || [], command.category, command)
    }
  }

  register(name, description, handler, aliases = [], category = 'Custom', extra = {}) {
    const normalized = normalizeCommandName(name)
    const normalizedAliases = aliases.map(normalizeCommandName).filter(Boolean)
    this.commands.set(normalized, {
      ...extra,
      name: normalized,
      description,
      handler,
      aliases: normalizedAliases,
      category,
    })
    for (const alias of normalizedAliases) this.aliases.set(alias, normalized)
  }

  resolve(name) {
    const normalized = normalizeCommandName(name)
    if (this.commands.has(normalized)) return normalized
    if (this.aliases.has(normalized)) return this.aliases.get(normalized)
    return null
  }

  parse(text) {
    if (typeof text !== 'string' || !text.startsWith('/')) return null
    const body = text.slice(1).trimStart()
    if (!body) return { isCommand: true, command: '', args: '', found: false, suggestions: this.list().slice(0, 8), error: 'Empty command' }
    const space = body.indexOf(' ')
    const rawName = normalizeCommandName(space > 0 ? body.slice(0, space) : body)
    const args = space > 0 ? body.slice(space + 1).trim() : ''
    const resolved = this.resolve(rawName)
    if (!resolved) {
      const suggestions = this.getSuggestions(rawName).slice(0, 5)
      const hint = suggestions.length ? ` Did you mean ${suggestions.map(c => '/' + c.name).join(', ')}?` : ''
      return { isCommand: true, command: rawName, args, found: false, suggestions, error: 'Unknown command: /' + rawName + hint }
    }
    const cmd = this.commands.get(resolved)
    return { isCommand: true, command: resolved, rawCommand: rawName, args, found: true, handler: cmd.handler, meta: cmd }
  }

  getSuggestions(prefix) {
    const p = normalizeCommandName(prefix)
    const out = []
    for (const cmd of this.commands.values()) {
      const score = this._scoreSuggestion(p, cmd)
      if (score > 0) out.push({ score, cmd })
    }
    return out.sort((a, b) => b.score - a.score || a.cmd.name.localeCompare(b.cmd.name)).map(item => item.cmd)
  }

  _scoreSuggestion(query, cmd) {
    if (!query) return 1
    const names = [cmd.name, ...(cmd.aliases || [])]
    if (names.some(name => name === query)) return 100
    if (names.some(name => name.startsWith(query))) return 90
    if (names.some(name => name.includes(query))) return 75
    if (cmd.description?.toLowerCase().includes(query)) return 45

    const bestDistance = Math.min(...names.map(name => editDistance(query, name)))
    const maxDistance = query.length <= 5 ? 1 : 2
    if (bestDistance <= maxDistance) return 60 - bestDistance
    return 0
  }

  execute(text) {
    const parsed = this.parse(text)
    if (!parsed) return null
    if (!parsed.found) return parsed
    try { return parsed.handler(parsed.args) } catch (err) { return { error: err.message } }
  }

  list() { return Array.from(this.commands.values()) }

  index() { return createCommandIndex(this.list()) }

  getByCategory() {
    const cats = {}
    for (const c of this.commands.values()) {
      ;(cats[c.category] = cats[c.category] || []).push(c)
    }
    return cats
  }

  search(q) {
    const lo = String(q || '').toLowerCase()
    return this.list().filter(c => c.name.includes(lo) || c.description.toLowerCase().includes(lo))
  }
}

function editDistance(a, b) {
  const x = String(a || '')
  const y = String(b || '')
  const dp = Array.from({ length: x.length + 1 }, () => Array(y.length + 1).fill(0))
  for (let i = 0; i <= x.length; i++) dp[i][0] = i
  for (let j = 0; j <= y.length; j++) dp[0][j] = j
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      )
    }
  }
  return dp[x.length][y.length]
}
