// ============================================================
// CommandLoader ?命令加载?// ?JSON 配置?Markdown 文件加载命令
// ============================================================

import { readdir, readFile, stat } from 'fs/promises'
import { join, extname, basename } from 'path'
import { homedir } from 'os'
import { fromJSON, fromMarkdown } from './CommandDefinition.mjs'

/**
 * 默认内置命令
 */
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

/**
 * 命令加载
   * - 加载内置命令
 * - 加载 JSON 配置命令
 * - 加载 Markdown 文件命令
 * - 支持全局和项目级命令
 */
export class CommandLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'mimocode')
    this.legacyGlobalDir = options.legacyGlobalDir || join(homedir(), '.config', 'cc')
    this.commands = new Map()
  }

  /**
   * 加载所有命
   * @param {object} [config] - 配置对象（包?command 字段
   * @returns {Promise<Map<string, object>>} 命令映射
   */
  async load(config) {
    this.commands.clear()

    // 1. 加载内置命令
    this._loadBuiltin()

    // 2. 加载全局 Markdown 命令
    await this._loadFromDirectory(join(this.legacyGlobalDir, 'commands'))
    await this._loadFromDirectory(join(this.globalDir, 'commands'))

    // 3. 加载项目 Markdown 命令
    await this._loadFromDirectory(join(this.cwd, '.cc', 'commands'))
    await this._loadFromDirectory(join(this.cwd, '.mimocode', 'commands'))
    await this._loadFromDirectory(join(this.cwd, 'commands'))

    // 4. 加载 JSON 配置命令
    if (config?.command) {
      this._loadFromConfig(config.command)
    }

    return this.commands
  }

  /**
   * 加载内置命令
   */
  _loadBuiltin() {
    for (const [name, cmd] of Object.entries(BUILTIN_COMMANDS)) {
      this.commands.set(name, { ...cmd })
    }
  }

  /**
   * 从配置加载命
   * @param {object} commandConfig - 命令配置对象
   */
  _loadFromConfig(commandConfig) {
    for (const [name, config] of Object.entries(commandConfig)) {
      try {
        const cmd = fromJSON(name, config)
        this.commands.set(name, cmd)
      } catch (err) {
        console.warn(`Failed to load command "${name}": ${err.message}`)
      }
    }
  }

  /**
   * 从目录加?Markdown 命令
   * @param {string} dir - 目录路径
   */
  async _loadFromDirectory(dir) {
    try {
      await stat(dir)
    } catch {
      return // 目录不存
      }

    try {
      const files = await readdir(dir)
      for (const file of files) {
        if (extname(file) !== '.md') continue

        const name = basename(file, '.md')
        const filepath = join(dir, file)

        try {
          const content = await readFile(filepath, 'utf-8')
          const cmd = fromMarkdown(name, content)
          this.commands.set(name, cmd)
        } catch (err) {
          console.warn(`Failed to load command "${name}" from ${filepath}: ${err.message}`)
        }
      }
    } catch (err) {
      console.warn(`Failed to read directory ${dir}: ${err.message}`)
    }
  }

  /**
   * 获取命令
   * @param {string} name - 命令名称
   * @returns {object|undefined}
   */
  get(name) {
    return this.commands.get(name)
  }

  /**
   * 列出所有命
   * @returns {Array}
   */
  list() {
    return Array.from(this.commands.values())
  }

  /**
   * 搜索命令
   * @param {string} query - 搜索关键
   * @returns {Array}
   */
  search(query) {
    const lower = query.toLowerCase()
    return this.list().filter(cmd =>
      cmd.name.toLowerCase().includes(lower) ||
      (cmd.description && cmd.description.toLowerCase().includes(lower))
    )
  }

  /**
   * 注册自定义命
   * @param {string} name - 命令名称
   * @param {object} definition - 命令定义
   */
  register(name, definition) {
    this.commands.set(name, {
      name,
      ...definition,
      source: definition.source || 'command',
    })
  }

  /**
   * 删除命令
   * @param {string} name - 命令名称
   */
  unregister(name) {
    this.commands.delete(name)
  }
}
