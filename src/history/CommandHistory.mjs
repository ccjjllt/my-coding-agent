// ============================================================
// History 鈥?鍛戒护鍘嗗彶绯荤粺
// 鎼滅储銆侀噸澶嶃€佺粺璁?// ============================================================

import { readFile, mkdir } from 'fs/promises'
import { dirname, join } from 'path'
import { homedir } from 'os'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

export class CommandHistory {
  constructor(options = {}) {
    this.filePath = options.filePath || join(homedir(), '.cc', 'history.json')
    this.maxSize = options.maxSize || 10000
    this.entries = []
    this._loaded = false
    this._loadFailed = null
  }

  async load() {
    if (this._loaded) return
    try {
      const content = await readFile(this.filePath, 'utf-8')
      const entries = JSON.parse(content)
      if (!Array.isArray(entries)) {
        this._loadFailed = new Error(`Command history file must contain an array: ${this.filePath}`)
        throw this._loadFailed
      }
      this.entries = entries
      this._loadFailed = null
    } catch (err) {
      if (err.code === 'ENOENT') {
        this.entries = []
        this._loadFailed = null
      } else if (err instanceof SyntaxError) {
        this._loadFailed = new Error(`Failed to parse command history file at ${this.filePath}: ${err.message}`)
        throw this._loadFailed
      } else {
        this._loadFailed = err
        throw err
      }
    }
    this._loaded = true
  }

  async save() {
    if (this._loadFailed) {
      throw new Error(`Refusing to overwrite command history after failed load at ${this.filePath}: ${this._loadFailed.message}`)
    }
    await mkdir(dirname(this.filePath), { recursive: true })
    await atomicWriteFile(this.filePath, JSON.stringify(this.entries.slice(-this.maxSize), null, 2), 'utf-8')
  }

  async add(entry) {
    await this.load()
    this.entries.push({
      ...entry,
      timestamp: Date.now(),
      id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    })
    if (this.entries.length > this.maxSize) {
      this.entries = this.entries.slice(-this.maxSize)
    }
    await this.save()
  }

  async search(query) {
    await this.load()
    const lower = query.toLowerCase()
    return this.entries.filter(e =>
      (e.command || '').toLowerCase().includes(lower) ||
      (e.description || '').toLowerCase().includes(lower)
    ).reverse()
  }

  async getRecent(count = 20) {
    await this.load()
    return this.entries.slice(-count).reverse()
  }

  async getStats() {
    await this.load()
    const commands = {}
    let totalTokens = 0
    for (const e of this.entries) {
      const cmd = e.command || 'unknown'
      commands[cmd] = (commands[cmd] || 0) + 1
      totalTokens += e.tokens || 0
    }
    return {
      totalCommands: this.entries.length,
      uniqueCommands: Object.keys(commands).length,
      totalTokens,
      topCommands: Object.entries(commands).sort((a, b) => b[1] - a[1]).slice(0, 10),
    }
  }

  async clear() {
    this.entries = []
    this._loadFailed = null
    await this.save()
  }
}

let _instance = null
export function getCommandHistory(options) {
  if (!_instance) _instance = new CommandHistory(options)
  return _instance
}
