// ============================================================
// Worktree �?Git Worktree 隔离系统
//
// 功能�?// - 创建隔离工作空间
// - 工作树生命周期管�?// - 符号链接优化（避�?node_modules 重复�?// - 自动清理旧工作树
// - 会话绑定
// ============================================================

import { mkdir, readFile, readdir, unlink, stat, symlink, access } from 'fs/promises'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { isAbsolute, join, relative, resolve } from 'path'
import { existsSync } from 'fs'
import { randomBytes } from 'crypto'
import { getGit } from '../git/Git.mjs'

/**
 * @typedef {Object} WorktreeConfig
 * @property {string} baseDir - 工作树基础目录
 * @property {string} maxAge - 最大存活时间（毫秒
   * @property {number} maxCount - 最大工作树数量
 * @property {boolean} symlinkNodeModules - 是否符号链接 node_modules
 */

/**
 * @typedef {Object} WorktreeInfo
 * @property {string} id - 工作�?ID
 * @property {string} path - 工作树路
   * @property {string} branch - 分支
   * @property {string} sessionId - 关联的会�?ID
 * @property {number} createdAt - 创建时间
 * @property {string} description - 描述
 */

export class Worktree {
  constructor(options = {}) {
    this.baseDir = options.baseDir || join(process.cwd(), '.cc', 'worktrees')
    this.maxAge = options.maxAge || 30 * 24 * 60 * 60 * 1000 // 30 �?    this.maxCount = options.maxCount || 10
    this.symlinkNodeModules = options.symlinkNodeModules !== false
    this._initialized = false
  }

  // ================================================================
  // 初始�?  // ================================================================

  async ensureDir() {
    if (this._initialized) return
    await mkdir(this.baseDir, { recursive: true })
    this._initialized = true
  }

  // ================================================================
  // 创建工作�?  // ================================================================

  /**
   * 创建新的工作�?   */
  async create(options = {}) {
    await this.ensureDir()

    const git = getGit()
    const root = await git.root()
    if (!root) {
      throw new Error('Not in a git repository')
    }

    // 生成唯一 ID
    const id = options.id || this._generateId()
    assertSafeWorktreeId(id)
    const branch = options.branch || `worktree/${id}`
    const description = options.description || `Worktree ${id}`
    const sessionId = options.sessionId || null

    // 创建工作树目�
    const worktreePath = join(this.baseDir, id)

    // 创建 git 工作�
    const result = await git.worktreeAdd(worktreePath, branch)
    if (!result.success) {
      throw new Error(`Failed to create worktree: ${result.error}`)
    }

    // 符号链接 node_modules
    if (this.symlinkNodeModules) {
      await this._symlinkNodeModules(root, worktreePath)
    }

    // 保存元数�
    const info = {
      id,
      path: worktreePath,
      branch,
      sessionId,
      createdAt: Date.now(),
      description,
      sourceRoot: root,
    }
    await this._saveMetadata(id, info)

    // 清理旧工作树
    await this._cleanupOldWorktrees()

    return info
  }

  /**
   * 恢复工作树（从元数据�?   */
  async resume(id) {
    const info = await this.getMetadata(id)
    if (!info) {
      throw new Error(`Worktree not found: ${id}`)
    }

    // 检查目录是否存�
    if (!existsSync(info.path)) {
      throw new Error(`Worktree directory not found: ${info.path}`)
    }

    return info
  }

  // ================================================================
  // 查询操作
  // ================================================================

  /**
   * 列出所有工作树
   */
  async list() {
    await this.ensureDir()

    const entries = await readdir(this.baseDir)
    const worktrees = []

    for (const entry of entries) {
      const metaPath = join(this.baseDir, entry, 'worktree.json')
      try {
        const content = await readFile(metaPath, 'utf-8')
        const info = parseWorktreeMetadata(content, metaPath, { expectedId: entry, baseDir: this.baseDir })
        info.exists = existsSync(info.path)
        worktrees.push(info)
      } catch (err) {
        if (err.code === 'ENOENT') continue
        throw new Error(`Failed to load worktree metadata at ${metaPath}: ${err.message}`)
      }
    }

    return worktrees.sort((a, b) => b.createdAt - a.createdAt)
  }

  /**
   * 获取工作树元数据
   */
  async getMetadata(id) {
    assertSafeWorktreeId(id)
    const metaPath = join(this.baseDir, id, 'worktree.json')
    try {
      const content = await readFile(metaPath, 'utf-8')
      return parseWorktreeMetadata(content, metaPath, { expectedId: id, baseDir: this.baseDir })
    } catch (err) {
      if (err.code !== 'ENOENT') {
        throw new Error(`Failed to load worktree metadata at ${metaPath}: ${err.message}`)
      }
      return null
    }
  }

  /**
   * 获取会话绑定的工作树
   */
  async getBySession(sessionId) {
    const worktrees = await this.list()
    return worktrees.find(w => w.sessionId === sessionId) || null
  }

  // ================================================================
  // 删除操作
  // ================================================================

  /**
   * 删除工作�?   */
  async remove(id, force = false) {
    const info = await this.getMetadata(id)
    if (!info) {
      throw new Error(`Worktree not found: ${id}`)
    }

    const git = getGit(info.sourceRoot)

    // 删除 git 工作�
    await git.worktreeRemove(info.path, force)

    // 删除元数据目�
    const metaDir = join(this.baseDir, id)
    if (existsSync(metaDir)) {
      await this._removeDir(metaDir)
    }

    return { success: true, id }
  }

  /**
   * 清理所有工作树
   */
  async clearAll(force = false) {
    const worktrees = await this.list()
    const results = []

    for (const wt of worktrees) {
      try {
        await this.remove(wt.id, force)
        results.push({ id: wt.id, success: true })
      } catch (err) {
        results.push({ id: wt.id, success: false, error: err.message })
      }
    }

    return results
  }

  // ================================================================
  // 文件操作
  // ================================================================

  /**
   * 获取工作树中的文件列�?   */
  async listFiles(id) {
    const info = await this.getMetadata(id)
    if (!info || !existsSync(info.path)) return []

    const files = []
    await this._walkDir(info.path, files, info.path)
    return files
  }

  /**
   * 读取工作树中的文�?   */
  async readFile(id, filePath) {
    const info = await this.getMetadata(id)
    if (!info) return null

    const fullPath = resolveInside(info.path, filePath, 'worktree file path')
    try {
      const content = await readFile(fullPath, 'utf-8')
      return content
    } catch {
      return null
    }
  }

  /**
   * 写入工作树中的文�?   */
  async writeFile(id, filePath, content) {
    const info = await this.getMetadata(id)
    if (!info) {
      throw new Error(`Worktree not found: ${id}`)
    }

   const fullPath = resolveInside(info.path, filePath, 'worktree file path')
    await atomicWriteFile(fullPath, content, 'utf-8')
   return { success: true, path: fullPath }
  }

  // ================================================================
  // 内部方法
  // ================================================================

  _generateId() {
    const timestamp = Date.now().toString(36)
    const random = randomBytes(4).toString('hex')
    return `wt_${timestamp}_${random}`
  }

  async _saveMetadata(id, info) {
    assertSafeWorktreeId(id)
    if (info?.id !== id) {
      throw new Error(`Worktree metadata id must match save id: ${id}`)
    }
    const metaDir = join(this.baseDir, id)
    await mkdir(metaDir, { recursive: true })
   const metaPath = join(metaDir, 'worktree.json')
    await atomicWriteFile(metaPath, JSON.stringify(info, null, 2), 'utf-8')
 }

  async _symlinkNodeModules(sourceRoot, worktreePath) {
    const sourceModules = join(sourceRoot, 'node_modules')
    const targetModules = join(worktreePath, 'node_modules')

    try {
      await access(sourceModules)
      if (!existsSync(targetModules)) {
        await symlink(sourceModules, targetModules, 'junction')
      }
    } catch {}
  }

  async _cleanupOldWorktrees() {
    const worktrees = await this.list()
    const now = Date.now()
    const failures = []

    // 按时间排序，删除过期�
    for (const wt of worktrees) {
      if (now - wt.createdAt > this.maxAge) {
        try {
          await this.remove(wt.id, true)
        } catch (err) {
          failures.push(wrapWorktreeCleanupError(wt, 'expired', err))
        }
      }
    }

    // 如果超过最大数量，删除最旧的
    const remaining = await this.list()
    if (remaining.length > this.maxCount) {
      const toDelete = remaining.slice(this.maxCount)
      for (const wt of toDelete) {
        try {
          await this.remove(wt.id, true)
        } catch (err) {
          failures.push(wrapWorktreeCleanupError(wt, 'excess', err))
        }
      }
    }

    if (failures.length) {
      const err = new Error(`Failed to cleanup ${failures.length} worktree(s): ${failures.map(f => f.worktreeId).join(', ')}`)
      err.failures = failures
      err.cause = failures[0]
      throw err
    }
  }

  async _walkDir(dir, files, baseDir) {
    const entries = await readdir(dir)
    for (const entry of entries) {
      if (entry === 'node_modules' || entry === '.git' || entry.startsWith('.')) continue
      const fullPath = join(dir, entry)
      const s = await stat(fullPath)
      if (s.isDirectory()) {
        await this._walkDir(fullPath, files, baseDir)
      } else {
        files.push(fullPath.substring(baseDir.length + 1))
      }
    }
  }

  async _removeDir(dir) {
    const entries = await readdir(dir)
    for (const entry of entries) {
      const fullPath = join(dir, entry)
      const s = await stat(fullPath)
      if (s.isDirectory()) {
        await this._removeDir(fullPath)
      } else {
        await unlink(fullPath)
      }
    }
    const { rmdir } = await import('fs/promises')
    await rmdir(dir)
  }
}

function assertSafeWorktreeId(id) {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error('Worktree id must be a non-empty string')
  }
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error(`Worktree id contains unsafe characters: ${id}`)
  }
}

function resolveInside(baseDir, requestedPath, label) {
  if (typeof requestedPath !== 'string' || requestedPath.trim() === '') {
    throw new Error(`${label} must be a non-empty relative path`)
  }
  if (requestedPath.includes('\0') || isAbsolute(requestedPath)) {
    throw new Error(`${label} must be a safe relative path: ${requestedPath}`)
  }

  const base = resolve(baseDir)
  const fullPath = resolve(base, requestedPath)
  const rel = relative(base, fullPath)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`${label} escapes worktree directory: ${requestedPath}`)
  }
  return fullPath
}

function wrapWorktreeCleanupError(worktree, reason, err) {
  const wrapped = new Error(`Failed to cleanup ${reason} worktree ${worktree.id} at ${worktree.path}: ${err.message}`)
  wrapped.cause = err
  wrapped.worktreeId = worktree.id
  wrapped.reason = reason
  wrapped.path = worktree.path
  if (err?.code) wrapped.code = err.code
  return wrapped
}

function parseWorktreeMetadata(content, metaPath, options = {}) {
  let info
  try {
    info = JSON.parse(content)
  } catch (err) {
    throw new Error(`Failed to parse worktree metadata at ${metaPath}: ${err.message}`)
  }
  if (!info || typeof info !== 'object' || Array.isArray(info)) {
    throw new Error(`Worktree metadata must be an object: ${metaPath}`)
  }
  assertSafeWorktreeId(info.id)
  if (options.expectedId && info.id !== options.expectedId) {
    throw new Error(`Worktree metadata id must match directory name at ${metaPath}`)
  }
  if (typeof info.path !== 'string' || info.path.trim() === '') {
    throw new Error(`Worktree metadata is missing path: ${metaPath}`)
  }
  if (typeof info.branch !== 'string' || info.branch.trim() === '') {
    throw new Error(`Worktree metadata is missing branch: ${metaPath}`)
  }
  if (!Number.isFinite(info.createdAt)) {
    throw new Error(`Worktree metadata is missing createdAt: ${metaPath}`)
  }
  if (info.sessionId != null && typeof info.sessionId !== 'string') {
    throw new Error(`Worktree metadata sessionId must be a string or null: ${metaPath}`)
  }
  if (info.sourceRoot != null && typeof info.sourceRoot !== 'string') {
    throw new Error(`Worktree metadata sourceRoot must be a string: ${metaPath}`)
  }
  if (options.baseDir) {
    const expectedPath = resolve(options.baseDir, info.id)
    const actualPath = resolve(info.path)
    if (actualPath !== expectedPath) {
      throw new Error(`Worktree metadata path must match its managed directory: ${metaPath}`)
    }
  }
  return info
}

// ============================================================
// 单例导出
// ============================================================

let _instance = null

export function getWorktree(options) {
  if (!_instance) {
    _instance = new Worktree(options)
  }
  return _instance
}

export function resetWorktree() {
  _instance = null
}
