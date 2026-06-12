// ============================================================
// FileWatcher �?文件监控系统
//
// 功能�?// - 监控文件变化
// - 忽略规则�?gitignore 风格�?// - 事件发布
// - 性能优化（防抖、批量处理）
// ============================================================

import { watch, readdir, stat } from 'fs/promises'
import { join, relative, resolve } from 'path'
import { existsSync, readFileSync } from 'fs'
import { EventEmitter } from 'events'
import { createHash } from 'crypto'

/**
 * @typedef {Object} WatchEvent
 * @property {'add'|'change'|'unlink'} type - 事件类型
 * @property {string} path - 文件路径
 * @property {number} timestamp - 时间
   * @property {number} [size] - 文件大小
 */

/**
 * @typedef {Object} WatcherConfig
 * @property {string[]} paths - 监控路径
 * @property {string[]} ignore - 忽略模式
 * @property {number} debounce - 防抖时间（毫秒）
 * @property {boolean} recursive - 是否递归监控
 */

/**
 * 默认忽略模式
 */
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
  }

  // ================================================================
  // 启动/停止
  // ================================================================

  /**
   * 开始监�?   */
  async start(paths) {
    if (this._running) return

    const watchPaths = paths || [this.cwd]
    this._running = true

    // 加载 .gitignore 规则
    this._loadGitignore()

    // 初始扫描
    for (const watchPath of watchPaths) {
      await this._scanDirectory(watchPath)
    }

    // 启动监控
    for (const watchPath of watchPaths) {
      await this._watchDirectory(watchPath)
    }

    this.emit('ready', { paths: watchPaths })
  }

  /**
   * 停止监控
   */
  async stop() {
    this._running = false

    // 关闭所�?watcher
    for (const [path, watcher] of this.watchers) {
      try {
        await watcher.close()
      } catch {}
    }
    this.watchers.clear()

    // 清除防抖定时�
    for (const timer of this._debounceTimers.values()) {
      clearTimeout(timer)
    }
    this._debounceTimers.clear()

    this.emit('stop')
  }

  // ================================================================
  // 查询
  // ================================================================

  /**
   * 获取当前文件列表
   */
  getFiles() {
    return Array.from(this.files.keys())
  }

  /**
   * 检查文件是否被监控
   */
  isWatching(filePath) {
    return this.files.has(filePath)
  }

  /**
   * 获取文件哈希
   */
  getFileHash(filePath) {
    return this.files.get(filePath)?.hash || null
  }

  // ================================================================
  // 内部：目录扫�?  // ================================================================

  async _scanDirectory(dir) {
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        const relativePath = relative(this.cwd, fullPath)

        // 检查忽略规�
        if (this._shouldIgnore(relativePath)) continue

        if (entry.isDirectory()) {
          if (this.recursive) {
            await this._scanDirectory(fullPath)
          }
        } else {
          // 记录文件
          try {
            const s = await stat(fullPath)
            const content = await this._readFileSafe(fullPath)
            const hash = content ? createHash('md5').update(content).digest('hex') : ''
            this.files.set(fullPath, {
              path: fullPath,
              relativePath,
              size: s.size,
              hash,
              mtime: s.mtimeMs,
            })
          } catch {}
        }
      }
    } catch {}
  }

  async _readFileSafe(path) {
    try {
      const { readFile } = await import('fs/promises')
      return await readFile(path, 'utf-8')
    } catch {
      return null
    }
  }

  // ================================================================
  // 内部：目录监�?  // ================================================================

  async _watchDirectory(dir) {
    try {
      const watcher = watch(dir, { recursive: this.recursive })

      watcher.on('change', (eventType, filename) => {
        if (!filename) return

        const fullPath = join(dir, filename)
        const relativePath = relative(this.cwd, fullPath)

        // 检查忽略规�
        if (this._shouldIgnore(relativePath)) return

        // 防抖处理
        this._debouncedEvent(eventType, fullPath, relativePath)
      })

      watcher.on('error', (err) => {
        this.emit('error', { path: dir, error: err })
      })

      this.watchers.set(dir, watcher)
    } catch (err) {
      this.emit('error', { path: dir, error: err })
    }
  }

  _debouncedEvent(type, fullPath, relativePath) {
    const key = `${type}:${fullPath}`

    // 清除之前的定时器
    if (this._debounceTimers.has(key)) {
      clearTimeout(this._debounceTimers.get(key))
    }

    // 设置新的定时�
    const timer = setTimeout(async () => {
      this._debounceTimers.delete(key)
      await this._processEvent(type, fullPath, relativePath)
    }, this.debounce)

    this._debounceTimers.set(key, timer)
  }

  async _processEvent(type, fullPath, relativePath) {
    const normalizedType = this._normalizeEventType(type)
    const now = Date.now()

    if (normalizedType === 'unlink') {
      // 文件删除
      const existing = this.files.get(fullPath)
      this.files.delete(fullPath)

      this.emit('change', {
        type: 'unlink',
        path: fullPath,
        relativePath,
        timestamp: now,
        size: existing?.size,
      })
    } else {
      // 文件添加或修�
      try {
        const s = await stat(fullPath)
        const content = await this._readFileSafe(fullPath)
        const hash = content ? createHash('md5').update(content).digest('hex') : ''

        const existing = this.files.get(fullPath)
        const eventType = existing ? 'change' : 'add'

        // 检查是否真正变�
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
      } catch {
        // 文件可能已被删除
      }
    }
  }

  _normalizeEventType(eventType) {
    if (eventType === 'rename') return 'unlink'
    return eventType
  }

  // ================================================================
  // 内部：忽略规�?  // ================================================================

  _shouldIgnore(relativePath) {
    const parts = relativePath.split(/[/\\]/)

    for (const part of parts) {
      if (this.ignore.includes(part)) return true
      if (this.ignore.some(pattern => {
        if (pattern.startsWith('*.')) {
          return part.endsWith(pattern.substring(1))
        }
        return part === pattern
      })) {
        return true
      }
    }

    // 检�?.gitignore 规则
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
    } catch {}
  }

  _matchGitignoreRule(path, rule) {
    // 简化的 gitignore 匹配
    if (rule.includes('*')) {
      const regex = new RegExp(
        '^' + rule.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$'
      )
      return regex.test(path.split('/').pop())
    }
    return path.includes(rule)
  }
}

// ============================================================
// 单例导出
// ============================================================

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
