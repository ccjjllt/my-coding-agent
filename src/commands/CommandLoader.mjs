import { readdir, readFile, stat } from 'fs/promises'
import { basename, extname, join } from 'path'
import { homedir } from 'os'
import { fromJSON, fromMarkdown } from './CommandDefinition.mjs'
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'

const BUILTIN_COMMANDS = {
  init: {
    name: 'init',
    description: 'Initialize AGENTS.md for the project',
    template: 'Create a comprehensive CLAUDE.md file for this project. Analyze the codebase structure, dependencies, and conventions.',
    source: 'builtin',
  },
  review: {
    name: 'review',
    description: 'Review recent changes',
    template: 'Review the recent git changes. List files changed, analyze the modifications, and suggest improvements.',
    source: 'builtin',
    subtask: true,
  },
  help: {
    name: 'help',
    description: 'Show available commands',
    template: '',
    source: 'builtin',
  },
}

function isMissingPathError(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
}

export class CommandLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'mimocode')
    this.legacyGlobalDir = options.legacyGlobalDir || join(homedir(), '.config', 'cc')
    this.commands = new Map()
  }

  async load(config) {
    this.commands.clear()
    this._loadBuiltin()

    await this._loadFromDirectory(join(this.legacyGlobalDir, 'commands'))
    await this._loadFromDirectory(join(this.globalDir, 'commands'))
    await this._loadFromDirectory(join(this.cwd, '.cc', 'commands'))
    await this._loadFromDirectory(join(this.cwd, '.mimocode', 'commands'))
    await this._loadFromDirectory(join(this.cwd, 'commands'))

    if (config?.command) {
      this._loadFromConfig(config.command)
    }

    return this.commands
  }

  _loadBuiltin() {
    for (const [name, cmd] of Object.entries(BUILTIN_COMMANDS)) {
      this.commands.set(name, { ...cmd })
    }
  }

  _loadFromConfig(commandConfig) {
    for (const [name, config] of Object.entries(commandConfig)) {
      try {
        const cmd = fromJSON(name, config)
        this.commands.set(name, cmd)
      } catch (err) {
        throw new Error(`Failed to load command "${name}" from config: ${err.message}`)
      }
    }
  }

  async _loadFromDirectory(dir) {
    try {
      const info = await stat(dir)
      if (!info.isDirectory()) throw new Error('not a directory')
    } catch (err) {
      if (isMissingPathError(err)) return
      throw new Error(`Failed to inspect command directory at ${dir}: ${err.message}`)
    }

    let files
    try {
      files = await readdir(dir)
    } catch (err) {
      throw new Error(`Failed to read command directory at ${dir}: ${err.message}`)
    }

    for (const file of files) {
      if (extname(file) !== '.md') continue
      const name = basename(file, '.md')
      const filepath = join(dir, file)

      try {
        const content = await readFile(filepath, 'utf-8')
        const cmd = fromMarkdown(name, content)
        this.commands.set(name, cmd)
      } catch (err) {
        throw new Error(`Failed to load command "${name}" from ${filepath}: ${err.message}`)
      }
    }
  }

  get(name) {
    return this.commands.get(name)
  }

  list() {
    return Array.from(this.commands.values())
  }

  search(query) {
    const lower = query.toLowerCase()
    return this.list().filter(cmd =>
      cmd.name.toLowerCase().includes(lower) ||
      (cmd.description && cmd.description.toLowerCase().includes(lower))
    )
  }

  register(name, definition) {
    assertSafeExtensionName(name, 'Command name')
    this.commands.set(name, {
      name,
      ...definition,
      source: definition.source || 'command',
    })
  }

  unregister(name) {
    this.commands.delete(name)
  }
}
