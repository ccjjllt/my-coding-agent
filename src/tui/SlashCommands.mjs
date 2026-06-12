// ============================================================
// TUI SlashCommands - parse, register, suggest, execute
// ============================================================

export class SlashCommands {
  constructor() {
    this.commands = new Map()
    this.aliases = new Map()
    this._registerBuiltins()
  }

  _registerBuiltins() {
    const builtins = [
      ['help', 'Show available commands', () => ({ action: 'help' }), [], 'Core'],
      ['clear', 'Clear the screen', () => ({ action: 'clear' }), [], 'Core'],
      ['compact', 'Compact conversation context', () => ({ action: 'compact' }), [], 'Core'],
      ['exit', 'Exit the application', () => ({ action: 'exit' }), ['quit'], 'Core'],
      ['model', 'Change or view current model', (args) => ({ action: 'model', args }), [], 'Provider'],
      ['providers', 'List available providers', () => ({ action: 'providers' }), [], 'Provider'],
      ['session', 'Manage sessions', (args) => ({ action: 'session', args }), [], 'Session'],
      ['theme', 'Change theme', (args) => ({ action: 'theme', args }), [], 'Settings'],
    ]
    for (const [name, description, handler, aliases, category] of builtins) {
      this.register(name, description, handler, aliases, category)
    }
  }

  register(name, description, handler, aliases = [], category = 'Custom') {
    this.commands.set(name, { name, description, handler, aliases, category })
    for (const a of aliases) this.aliases.set(a, name)
  }

  resolve(name) {
    if (this.commands.has(name)) return name
    if (this.aliases.has(name)) return this.aliases.get(name)
    return null
  }

  parse(text) {
    if (typeof text !== 'string' || !text.startsWith('/')) return null
    const body = text.slice(1)
    const space = body.indexOf(' ')
    const rawName = space > 0 ? body.slice(0, space) : body
    const args = space > 0 ? body.slice(space + 1).trim() : ''
    const resolved = this.resolve(rawName)
    if (!resolved) {
      return { isCommand: true, command: rawName, args, found: false, error: 'Unknown command: /' + rawName }
    }
    const cmd = this.commands.get(resolved)
    return { isCommand: true, command: resolved, args, found: true, handler: cmd.handler }
  }

  getSuggestions(prefix) {
    const p = String(prefix || '').toLowerCase()
    const out = []
    for (const cmd of this.commands.values()) {
      if (cmd.name.startsWith(p)) out.push(cmd)
      else if (cmd.aliases?.some(a => a.startsWith(p))) out.push(cmd)
    }
    return out
  }

  execute(text) {
    const parsed = this.parse(text)
    if (!parsed) return null
    if (!parsed.found) return parsed
    try { return parsed.handler(parsed.args) } catch (err) { return { error: err.message } }
  }

  list() { return Array.from(this.commands.values()) }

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
