import { readdir, readFile, stat } from 'fs/promises'
import { existsSync, readFileSync, watch as fsWatch } from 'fs'
import { createHash } from 'crypto'
import { EventEmitter } from 'events'
import { join, relative } from 'path'

const DEFAULT_IGNORE = [
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '__pycache__',
  '.pyc',
  '.DS_Store',
  'Thumbs.db',
]

export class FileWatcher extends EventEmitter {
  constructor(options = {}) {
    super()
    this.cwd = options.cwd || process.cwd()
    this.ignore = [...DEFAULT_IGNORE, ...(options.ignore || [])]
    this.debounce = options.debounce || 100
    this.recursive = options.recursive !== false
    this.watchers = new Map()
    this.files = new Map()
    this._debounceTimers = new Map()
    this._running = false
    this._gitignoreRules = []
    this._watchImpl = options.watchImpl || fsWatch
  }

  async start(paths) {
    if (this._running) return

    const watchPaths = paths || [this.cwd]
    this._running = true
    this._loadGitignore()

    for (const watchPath of watchPaths) {
      await this._scanDirectory(watchPath)
    }

    for (const watchPath of watchPaths) {
      await this._watchDirectory(watchPath)
    }

    this.emit('ready', { paths: watchPaths })
  }

  async stop() {
    this._running = false

    for (const [path, watcher] of this.watchers) {
      try {
        watcher?.close?.()
      } catch (err) {
        this._emitWatcherError('watch-stop', path, err)
      }
    }
    this.watchers.clear()

    for (const timer of this._debounceTimers.values()) {
      clearTimeout(timer)
    }
    this._debounceTimers.clear()

    this.emit('stop')
  }

  getFiles() {
    return Array.from(this.files.keys())
  }

  isWatching(filePath) {
    return this.files.has(filePath)
  }

  getFileHash(filePath) {
    return this.files.get(filePath)?.hash || null
  }

  async _scanDirectory(dir) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (err) {
      this._emitWatcherError('scan', dir, err)
      return
    }

    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      const relativePath = relative(this.cwd, fullPath)
      if (this._shouldIgnore(relativePath)) continue

      if (entry.isDirectory()) {
        if (this.recursive) await this._scanDirectory(fullPath)
        continue
      }

      await this._rememberFile(fullPath, relativePath)
    }
  }

  async _rememberFile(fullPath, relativePath) {
    try {
      const s = await stat(fullPath)
      const content = await this._readFileSafe(fullPath)
      const hash = content === null ? '' : createHash('md5').update(content).digest('hex')
      this.files.set(fullPath, {
        path: fullPath,
        relativePath,
        size: s.size,
        hash,
        mtime: s.mtimeMs,
      })
    } catch (err) {
      this._emitWatcherError('scan-file', fullPath, err)
    }
  }

  async _readFileSafe(path) {
    try {
      return await readFile(path, 'utf-8')
    } catch {
      return null
    }
  }

  async _watchDirectory(dir) {
    try {
      const watcher = this._watchImpl(dir, { recursive: this.recursive }, (eventType, filename) => {
        if (!filename) return

        const fullPath = join(dir, String(filename))
        const relativePath = relative(this.cwd, fullPath)
        if (this._shouldIgnore(relativePath)) return

        this._debouncedEvent(eventType, fullPath, relativePath)
      })

      watcher?.on?.('error', (err) => {
        this._emitWatcherError('watch-runtime', dir, err)
      })

      this.watchers.set(dir, watcher)
    } catch (err) {
      this._emitWatcherError('watch-start', dir, err)
    }
  }

  _emitWatcherError(kind, path, error) {
    const event = {
      kind,
      path,
      error,
      message: error?.message || String(error),
    }
    this.emit('watcherError', event)
    if (this.listenerCount('error') > 0) {
      this.emit('error', event)
    }
  }

  _debouncedEvent(type, fullPath, relativePath) {
    const key = `${type}:${fullPath}`
    if (this._debounceTimers.has(key)) {
      clearTimeout(this._debounceTimers.get(key))
    }

    const timer = setTimeout(async () => {
      this._debounceTimers.delete(key)
      await this._processEvent(type, fullPath, relativePath)
    }, this.debounce)

    this._debounceTimers.set(key, timer)
  }

  async _processEvent(type, fullPath, relativePath) {
    let normalizedType = this._normalizeEventType(type)
    if (normalizedType === 'rename') {
      normalizedType = existsSync(fullPath) ? 'change' : 'unlink'
    }
    const now = Date.now()

    if (normalizedType === 'unlink') {
      const existing = this.files.get(fullPath)
      this.files.delete(fullPath)
      this.emit('change', {
        type: 'unlink',
        path: fullPath,
        relativePath,
        timestamp: now,
        size: existing?.size,
      })
      return
    }

    try {
      const s = await stat(fullPath)
      const content = await this._readFileSafe(fullPath)
      const hash = content === null ? '' : createHash('md5').update(content).digest('hex')
      const existing = this.files.get(fullPath)
      const eventType = existing ? 'change' : 'add'

      if (existing && existing.hash === hash) return

      this.files.set(fullPath, {
        path: fullPath,
        relativePath,
        size: s.size,
        hash,
        mtime: s.mtimeMs,
      })

      this.emit('change', {
        type: eventType,
        path: fullPath,
        relativePath,
        timestamp: now,
        size: s.size,
        previousHash: existing?.hash,
      })
    } catch (err) {
      if (err?.code === 'ENOENT') {
        await this._processEvent('rename', fullPath, relativePath)
        return
      }
      this._emitWatcherError('process-event', fullPath, err)
    }
  }

  _normalizeEventType(eventType) {
    return eventType
  }

  _shouldIgnore(relativePath) {
    const parts = relativePath.split(/[/\\]/)

    for (const part of parts) {
      if (this.ignore.includes(part)) return true
      if (this.ignore.some(pattern => {
        if (pattern.startsWith('*.')) return part.endsWith(pattern.substring(1))
        return part === pattern
      })) {
        return true
      }
    }

    for (const rule of this._gitignoreRules) {
      if (this._matchGitignoreRule(relativePath, rule)) return true
    }

    return false
  }

  _loadGitignore() {
    try {
      const gitignorePath = join(this.cwd, '.gitignore')
      if (!existsSync(gitignorePath)) return

      const content = readFileSync(gitignorePath, 'utf-8')
      this._gitignoreRules = content
        .split('\n')
        .map(line => line.trim())
        .filter(line => line && !line.startsWith('#'))
    } catch (err) {
      this._emitWatcherError('gitignore', this.cwd, err)
    }
  }

  _matchGitignoreRule(path, rule) {
    if (rule.includes('*')) {
      const regex = new RegExp(
        '^' + rule.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$'
      )
      return regex.test(path.split(/[\\/]/).pop())
    }
    return path.includes(rule)
  }
}

let _instance = null

export function getFileWatcher(options) {
  if (!_instance) {
    _instance = new FileWatcher(options)
  }
  return _instance
}

export function resetFileWatcher() {
  if (_instance) {
    _instance.stop()
    _instance = null
  }
}
