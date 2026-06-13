// ============================================================
// FileSnapshot �?文件级快照系�?//
// 功能�?// - 编辑前自动备份文�?// - 支持撤销/重做
// - 差异追踪
// - 自动清理旧快�?// ============================================================

import { readFile, mkdir, readdir, unlink, stat } from 'fs/promises'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'path'
import { existsSync } from 'fs'
import { createHash } from 'crypto'

/**
 * @typedef {Object} FileSnapshot
 * @property {string} id - 快照 ID
 * @property {string} filePath - 原始文件路径
 * @property {string} backupPath - 备份文件路径
 * @property {string} contentHash - 内容哈希
 * @property {number} timestamp - 创建时间
 * @property {string} reason - 创建原因
 * @property {number} size - 文件大小
 */

/**
 * @typedef {Object} SnapshotStats
 * @property {number} totalSnapshots - 总快照数
 * @property {number} totalSize - 总大小（字节
   * @property {number} oldestSnapshot - 最旧快照时
   * @property {number} newestSnapshot - 最新快照时�? */

export class FileSnapshot {
  constructor(options = {}) {
    this.baseDir = options.baseDir || join(process.cwd(), '.cc', 'snapshots')
    this.maxSnapshots = options.maxSnapshots || 100
    this.maxAge = options.maxAge || 7 * 24 * 60 * 60 * 1000 // 7 �?    this._initialized = false
  }

  // ================================================================
  // 初始�?  // ================================================================

  async ensureDir() {
    if (this._initialized) return
    await mkdir(this.baseDir, { recursive: true })
    this._initialized = true
  }

  // ================================================================
  // 快照操作
  // ================================================================

  /**
   * 创建文件快照（编辑前调用�?   */
  async snapshot(filePath, reason = 'edit') {
    await this.ensureDir()

    try {
      const content = await readFile(filePath, 'utf-8')
      const contentHash = createHash('md5').update(content).digest('hex')
      const timestamp = Date.now()
      const id = `${timestamp}_${contentHash.substring(0, 8)}`

      // 创建备份目录
      const backupDir = join(this.baseDir, this._sanitizePath(filePath))
      await mkdir(backupDir, { recursive: true })

      // 备份文件
     const backupPath = join(backupDir, `${id}${extname(filePath) || '.backup'}`)
      await atomicWriteFile(backupPath, content, 'utf-8')

      const snapshot = {
        id,
        filePath,
        backupPath,
        contentHash,
        timestamp,
        reason,
        size: Buffer.byteLength(content, 'utf-8'),
      }

      // 保存元数�
      await this._saveMetadata(backupDir, snapshot)

      // 清理旧快�
      await this._cleanupOldSnapshots(backupDir)

      return snapshot
    } catch (err) {
      if (err.code === 'ENOENT') {
        // 文件不存在，创建空快�
        return this._createEmptySnapshot(filePath, reason)
      }
      throw err
    }
  }

  /**
   * 恢复文件到快照状�?   */
  async restore(snapshotId) {
    await this.ensureDir()

    const metadata = await this._findSnapshot(snapshotId)
    if (!metadata) {
      throw new Error(`Snapshot not found: ${snapshotId}`)
    }

   const content = await readFile(metadata.backupPath, 'utf-8')
    await atomicWriteFile(metadata.filePath, content, 'utf-8')

    return { success: true, filePath: metadata.filePath, snapshotId }
  }

  /**
   * 获取文件的快照历�?   */
  async history(filePath) {
    await this.ensureDir()

    const backupDir = join(this.baseDir, this._sanitizePath(filePath))
    if (!existsSync(backupDir)) return []

    const files = await readdir(backupDir)
    const snapshots = []

    for (const file of files) {
      if (file.endsWith('.meta.json')) {
        snapshots.push(await readSnapshotMetadata(join(backupDir, file)))
      }
    }

    return snapshots.sort((a, b) => b.timestamp - a.timestamp)
  }

  /**
   * 获取快照的文件内�?   */
  async getContent(snapshotId) {
    const metadata = await this._findSnapshot(snapshotId)
    if (!metadata) return null
    return await readFile(metadata.backupPath, 'utf-8')
  }

  /**
   * 比较快照与当前文�?   */
  async diff(snapshotId) {
    const metadata = await this._findSnapshot(snapshotId)
    if (!metadata) return null

    const currentContent = await readFile(metadata.filePath, 'utf-8')
    const snapshotContent = await readFile(metadata.backupPath, 'utf-8')

    if (currentContent === snapshotContent) {
      return { identical: true, changes: [] }
    }

      // 简单行�?diff
    const currentLines = currentContent.split('\n')
    const snapshotLines = snapshotContent.split('\n')
    const changes = []

    const maxLen = Math.max(currentLines.length, snapshotLines.length)
    for (let i = 0; i < maxLen; i++) {
      if (currentLines[i] !== snapshotLines[i]) {
        changes.push({
          line: i + 1,
          old: snapshotLines[i] || null,
          new: currentLines[i] || null,
        })
      }
    }

    return { identical: false, changes }
  }

  /**
   * 获取统计信息
   */
  async stats() {
    await this.ensureDir()

    const allSnapshots = await this._findAllSnapshots()
    if (allSnapshots.length === 0) {
      return { totalSnapshots: 0, totalSize: 0, oldestSnapshot: null, newestSnapshot: null }
    }

    let totalSize = 0
    let oldest = Infinity
    let newest = 0

    for (const snap of allSnapshots) {
      totalSize += snap.size || 0
      if (snap.timestamp < oldest) oldest = snap.timestamp
      if (snap.timestamp > newest) newest = snap.timestamp
    }

    return {
      totalSnapshots: allSnapshots.length,
      totalSize,
      oldestSnapshot: oldest,
      newestSnapshot: newest,
    }
  }

  /**
   * 清理所有快�?   */
  async clearAll() {
    await this.ensureDir()

    const entries = await readdir(this.baseDir)
    for (const entry of entries) {
      const fullPath = join(this.baseDir, entry)
      const s = await stat(fullPath)
      if (s.isDirectory()) {
        await this._removeDir(fullPath)
      }
    }

    return { success: true }
  }

  // ================================================================
  // 内部方法
  // ================================================================

  _sanitizePath(filePath) {
    return sanitizeSnapshotPath(filePath)
  }

  async _saveMetadata(backupDir, snapshot) {
   assertSafeSnapshotId(snapshot.id)
   const metaPath = join(backupDir, `${snapshot.id}.meta.json`)
    await atomicWriteFile(metaPath, JSON.stringify(snapshot, null, 2), 'utf-8')
  }

  async _findSnapshot(snapshotId) {
    assertSafeSnapshotId(snapshotId)
    const allSnapshots = await this._findAllSnapshots()
    return allSnapshots.find(s => s.id === snapshotId) || null
  }

  async _findAllSnapshots() {
    const snapshots = []

    try {
      const entries = await readdir(this.baseDir)
      for (const entry of entries) {
        const entryPath = join(this.baseDir, entry)
        const s = await stat(entryPath)
        if (s.isDirectory()) {
          const files = await readdir(entryPath)
          for (const file of files) {
            if (file.endsWith('.meta.json')) {
              snapshots.push(await readSnapshotMetadata(join(entryPath, file)))
            }
          }
        }
      }
    } catch (err) {
      if (err.code === 'ENOENT') return []
      throw err
    }

    return snapshots
  }

  async _cleanupOldSnapshots(backupDir) {
    try {
      const files = await readdir(backupDir)
      const metaFiles = files.filter(f => f.endsWith('.meta.json'))

      if (metaFiles.length <= this.maxSnapshots) return

      // 按时间排序，删除最旧的
      const snapshots = []
      for (const file of metaFiles) {
        snapshots.push(await readSnapshotMetadata(join(backupDir, file)))
      }

      snapshots.sort((a, b) => a.timestamp - b.timestamp)

      const toDelete = snapshots.slice(0, snapshots.length - this.maxSnapshots)
      for (const snap of toDelete) {
        await unlinkSnapshotCleanup(snap.backupPath, snap.id, 'backup', { missingOk: true })
        await unlinkSnapshotCleanup(join(backupDir, `${snap.id}.meta.json`), snap.id, 'metadata')
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
  }

  _createEmptySnapshot(filePath, reason) {
    return {
      id: `empty_${Date.now()}`,
      filePath,
      backupPath: null,
      contentHash: '',
      timestamp: Date.now(),
      reason,
      size: 0,
      isEmpty: true,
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

async function readSnapshotMetadata(metaPath) {
  let metadata
  try {
    metadata = JSON.parse(await readFile(metaPath, 'utf-8'))
  } catch (err) {
    throw new Error(`Failed to parse snapshot metadata at ${metaPath}: ${err.message}`)
  }

  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error(`Snapshot metadata must be an object: ${metaPath}`)
  }
  if (typeof metadata.id !== 'string' || metadata.id.trim() === '') {
    throw new Error(`Snapshot metadata is missing id: ${metaPath}`)
  }
  assertSafeSnapshotId(metadata.id)
  if (basename(metaPath) !== `${metadata.id}.meta.json`) {
    throw new Error(`Snapshot metadata id must match its file name: ${metaPath}`)
  }
  if (typeof metadata.filePath !== 'string' || metadata.filePath.trim() === '') {
    throw new Error(`Snapshot metadata is missing filePath: ${metaPath}`)
  }
  if (basename(dirname(metaPath)) !== sanitizeSnapshotPath(metadata.filePath)) {
    throw new Error(`Snapshot metadata filePath must match its metadata directory: ${metaPath}`)
  }
  if (!metadata.isEmpty && (typeof metadata.backupPath !== 'string' || metadata.backupPath.trim() === '')) {
    throw new Error(`Snapshot metadata is missing backupPath: ${metaPath}`)
  }
  if (!metadata.isEmpty) {
    const backupPath = resolveInside(dirname(metaPath), metadata.backupPath, 'Snapshot backupPath')
    if (!basename(backupPath).startsWith(`${metadata.id}.`)) {
      throw new Error(`Snapshot metadata backupPath must match its id: ${metaPath}`)
    }
    metadata.backupPath = backupPath
  }
  if (!Number.isFinite(metadata.timestamp)) {
    throw new Error(`Snapshot metadata is missing timestamp: ${metaPath}`)
  }

  return metadata
}

function assertSafeSnapshotId(snapshotId) {
  if (typeof snapshotId !== 'string' || snapshotId.trim() === '') {
    throw new Error('Snapshot id must be a non-empty string')
  }
  if (!/^[A-Za-z0-9_-]+$/.test(snapshotId)) {
    throw new Error(`Snapshot id contains unsafe characters: ${snapshotId}`)
  }
}

function sanitizeSnapshotPath(filePath) {
  return filePath
    .replace(/^[A-Z]:\\/i, '')
    .replace(/[\/\\]/g, '_')
    .replace(/[^a-zA-Z0-9_\-.]/g, '_')
    .substring(0, 100)
}

function resolveInside(baseDir, requestedPath, label) {
  if (typeof requestedPath !== 'string' || requestedPath.trim() === '' || requestedPath.includes('\0')) {
    throw new Error(`${label} must be a non-empty safe path`)
  }
  const base = resolve(baseDir)
  const fullPath = isAbsolute(requestedPath) ? resolve(requestedPath) : resolve(base, requestedPath)
  const rel = relative(base, fullPath)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`${label} escapes snapshot directory: ${requestedPath}`)
  }
  return fullPath
}

async function unlinkSnapshotCleanup(filePath, snapshotId, label, options = {}) {
  try {
    await unlink(filePath)
  } catch (err) {
    if (options.missingOk && err?.code === 'ENOENT') return
    const wrapped = new Error(`Failed to cleanup snapshot ${label} for ${snapshotId} at ${filePath}: ${err.message}`)
    wrapped.cause = err
    wrapped.path = filePath
    wrapped.snapshotId = snapshotId
    if (err?.code) wrapped.code = err.code
    throw wrapped
  }
}

// ============================================================
// 单例导出
// ============================================================

let _instance = null

export function getFileSnapshot(options) {
  if (!_instance) {
    _instance = new FileSnapshot(options)
  }
  return _instance
}

export function resetFileSnapshot() {
  _instance = null
}
