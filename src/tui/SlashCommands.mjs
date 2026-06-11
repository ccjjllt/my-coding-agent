// ============================================================
// TUI SlashCommands — 斜杠命令
// ============================================================

/**
 * 斜杠命令管理器
 */
export class SlashCommands {
  constructor() {
    this.commands = this._initCommands()
  }

  _initCommands() {
    return {
      help: {
        description: 'Show available commands',
        category: 'Core',
        handler: () => this._showHelp(),
      },
      clear: {
        description: 'Clear the screen',
        category: 'Core',
        handler: () => ({ action: 'clear' }),
      },
      compact: {
        description: 'Compact conversation context',
        category: 'Core',
        handler: () => ({ action: 'compact' }),
      },
      exit: {
        description: 'Exit the application',
        category: 'Core',
        handler: () => ({ action: 'exit' }),
      },
      model: {
        description: 'Change or view current model',
        category: 'Provider',
        handler: (args) => ({ action: 'model', args }),
      },
      providers: {
        description: 'List available providers',
        category: 'Provider',
        handler: () => ({ action: 'providers' }),
      },
      session: {
        description: 'Manage sessions',
        category: 'Session',
        handler: (args) => ({ action: 'session', args }),
      },
      theme: {
        description: 'Change theme',
        category: 'Settings',
        handler: (args) => ({ action: 'theme', args }),
      },
    }
  }

  /**
   * 解析命令
   */
  parse(text) {
    if (!text.startsWith('/')) return null

    const parts = text.slice(1).split(/\s+/)
    const name = parts[0]
    const args = parts.slice(1).join(' ')

    const cmd = this.commands[name]
    if (!cmd) return { error: `Unknown command: /${name}` }

    return {
      name,
      args,
      handler: cmd.handler,
    }
  }

  /**
   * 执行命令
   */
  execute(text) {
    const parsed = this.parse(text)
    if (!parsed) return null
    if (parsed.error) return parsed

    try {
      return parsed.handler(parsed.args)
    } catch (err) {
      return { error: err.message }
    }
  }

  /**
   * 获取命令列表
   */
  list() {
    return Object.entries(this.commands).map(([name, cmd]) => ({
      name,
      ...cmd,
    }))
  }

  /**
   * 按分类获取命令
   */
  getByCategory() {
    const categories = {}
    for (const [name, cmd] of Object.entries(this.commands)) {
      if (!categories[cmd.category]) categories[cmd.category] = []
      categories[cmd.category].push({ name, ...cmd })
    }
    return categories
  }

  /**
   * 搜索命令
   */
  search(query) {
    const lower = query.toLowerCase()
    return this.list().filter(cmd =>
      cmd.name.includes(lower) || cmd.description.toLowerCase().includes(lower)
    )
  }

  _showHelp() {
    const categories = this.getByCategory()
    const lines = ['Available commands:']
    for (const [category, cmds] of Object.entries(categories)) {
      lines.push(`\n${category}:`)
      for (const cmd of cmds) {
        lines.push(`  /${cmd.name.padEnd(12)} ${cmd.description}`)
      }
    }
    return { action: 'help', content: lines.join('\n') }
  }
}
