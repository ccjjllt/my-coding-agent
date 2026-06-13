// ============================================================
// TUI FileReference — @ 文件引用检测
// ============================================================

import { readdir, stat } from 'fs/promises'
import { join, relative, resolve } from 'path'
import { existsSync } from 'fs'

/**
 * 文件引用检测器
 * 检测 @ 文件引用并提供补全
 */
export class FileReference {
  constructor(cwd) {
    this.cwd = cwd
    this.cache = null
    this.cacheTime = 0
    this.CACHE_TTL = 5000
  }

  /**
   * 检测文本中的 @-mention
   */
  detect(text, cursorPos) {
    const beforeCursor = text.slice(0, cursorPos)
    const atIndex = beforeCursor.lastIndexOf('@')
    if (atIndex === -1) return null

    const afterAt = beforeCursor.slice(atIndex + 1)
    if (afterAt.length === 0) return null

    if (atIndex > 0) {
      const charBefore = beforeCursor[atIndex - 1]
      if (/\w/.test(charBefore)) return null
    }

    return {
      found: true,
      query: afterAt,
      start: atIndex,
      end: cursorPos,
    }
  }

  /**
   * 搜索文件
   */
  async search(query) {
    const files = await this._getFiles()
    if (!query) return files.slice(0, 10)

    const lower = query.toLowerCase().replaceAll('\\', '/')
    return files
      .filter(f => f.displayPath.toLowerCase().includes(lower) || f.name.toLowerCase().includes(lower))
      .slice(0, 10)
  }

  /**
   * 获取文件列表（带缓存）
   */
  async _getFiles() {
    if (this.cache && Date.now() - this.cacheTime < this.CACHE_TTL) {
      return this.cache
    }

    const files = []
    await this._walkDir(this.cwd, files, 0, 5)
    this.cache = files
    this.cacheTime = Date.now()
    return files
  }

  /**
   * 模糊匹配评分，用于文件引用补全排序
   */
  _fuzzyScore(query, name, relativePath) {
    if (!query) return 1
    const needle = query.toLowerCase()
    const fileName = name.toLowerCase()
    const rel = relativePath.toLowerCase()

    if (fileName === needle || rel === needle) return 100
    if (fileName.startsWith(needle) || rel.startsWith(needle)) return 85
    if (fileName.includes(needle) || rel.includes(needle)) return 60

    let pos = 0
    let score = 0
    for (const ch of needle) {
      const next = rel.indexOf(ch, pos)
      if (next === -1) return 0
      score += Math.max(1, 10 - (next - pos))
      pos = next + 1
    }
    return score
  }

  async _walkDir(dir, files, depth, maxDepth) {
    if (depth > maxDepth) return
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          await this._walkDir(fullPath, files, depth + 1, maxDepth)
        } else {
          const relativePath = relative(this.cwd, fullPath)
          files.push({
            name: entry.name,
            path: fullPath,
            relativePath,
            displayPath: relativePath.replaceAll('\\', '/'),
            ext: entry.name.includes('.') ? entry.name.split('.').pop() : '',
          })
        }
      }
    } catch {}
  }
}
