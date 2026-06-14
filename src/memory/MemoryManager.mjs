import { mkdirSync } from 'fs'
import { readFile, mkdir } from 'fs/promises'
import { dirname, join } from 'path'
import { MemoryStore } from './MemoryStore.mjs'
import { memoryDir, projectHash } from './projectHash.mjs'
import { atomicWriteFile } from './atomicWrite.mjs'
import { withWorkspaceLock } from './workspaceLock.mjs'
import { sliceUtf8 } from '../utils/utf8slice.mjs'

const TOKEN_BUDGET = 2000
const CATEGORY_PRIORITY = {
  directive: 0,
  decision: 1,
  preference: 2,
  fact: 3,
  note: 4,
}

function isMissingFileError(err) {
  return err?.code === 'ENOENT'
}

function wrapMemoryReadError(err, filePath) {
  const wrapped = new Error(`Failed to read memory file ${filePath}: ${err.message}`)
  wrapped.cause = err
  wrapped.path = filePath
  if (err?.code) wrapped.code = err.code
  return wrapped
}

function compareMemoryForContext(a, b) {
  const accessDelta = (b.accessCount || 0) - (a.accessCount || 0)
  if (accessDelta !== 0) return accessDelta

  const priorityDelta = (CATEGORY_PRIORITY[a.category] ?? 10) - (CATEGORY_PRIORITY[b.category] ?? 10)
  if (priorityDelta !== 0) return priorityDelta

  return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
}

export class MemoryManager {
  constructor(baseDir) {
    this.baseDir = baseDir
    mkdirSync(baseDir, { recursive: true })
    this.store = new MemoryStore(join(baseDir, 'memories.db'))
  }

  async write({ category, content, scope = 'project', projectPath = null, source = 'manual' }) {
    const projectHashValue = scope === 'project' && projectPath
      ? projectHash(projectPath)
      : null

    const id = this.store.create({
      category,
      content,
      projectHash: projectHashValue,
      sessionId: `manual-${Date.now()}`,
      // C2：记忆来源标签（manual/dream/distill/precipitate/recall）
      source,
    })

    // Also write to markdown
    if (scope === 'global') {
      await this._appendToMarkdown(
        join(this.baseDir, 'global', 'MEMORY.md'),
        `[${category}] ${content}`
      )
    } else if (projectPath) {
      const line = `[${category}] ${content}`
      const mdPath = join(this.baseDir, 'projects', projectHash(projectPath), 'MEMORY.md')
      await this._appendToMarkdown(mdPath, line)
      const legacyPath = join(projectPath, memoryDir(projectPath), 'MEMORY.md')
      if (legacyPath !== mdPath) {
        await this._appendToMarkdown(legacyPath, line)
      }
    }

    return id
  }

  async search(query, { category = null, limit = 10 } = {}) {
    return this.store.search(query, { category, limit })
  }

  async loadContext(projectPath) {
    const parts = []

    // Global memories
    const globals = this.store.getGlobal()
    globals.sort(compareMemoryForContext)
    if (globals.length > 0) {
      parts.push('### User Preferences')
      for (const m of globals) {
        parts.push(`- [${m.category}] ${m.content}`)
        this.store.recordAccess(m.id)
      }
    }

    // Read global markdown file
    const globalMdPath = join(this.baseDir, 'global', 'MEMORY.md')
    try {
      const globalMd = await readFile(globalMdPath, 'utf-8')
      if (globalMd.trim()) {
        if (parts.length === 0) {
          parts.push('### User Preferences')
        }
        parts.push(globalMd)
      }
    } catch (err) {
      if (!isMissingFileError(err)) throw wrapMemoryReadError(err, globalMdPath)
    }

    // Project memories
    if (projectPath) {
      const hash = projectHash(projectPath)
      const projectMems = this.store.getByProject(hash)
      projectMems.sort(compareMemoryForContext)
      if (projectMems.length > 0) {
        parts.push('### Project Context')
        for (const m of projectMems) {
          parts.push(`- [${m.category}] ${m.content}`)
          this.store.recordAccess(m.id)
        }
      }

      // Read project markdown files (baseDir plus legacy .chovy/memory path)
      const mdPaths = [
        join(this.baseDir, 'projects', projectHash(projectPath), 'MEMORY.md'),
        join(projectPath, memoryDir(projectPath), 'MEMORY.md'),
      ]
      let addedDetails = false
      for (const mdPath of [...new Set(mdPaths)]) {
        try {
          const md = await readFile(mdPath, 'utf-8')
          if (md.trim()) {
            if (!addedDetails) {
              parts.push('### Detailed Notes')
              addedDetails = true
            }
            parts.push(md)
          }
        } catch (err) {
          if (!isMissingFileError(err)) throw wrapMemoryReadError(err, mdPath)
        }
      }
    }

    const full = parts.join('\n')

    // C5：UTF-8 安全截断（此前 slice(0,maxChars) 会劈开 CJK/emoji）。
    const maxChars = TOKEN_BUDGET * 4
    if (full.length > maxChars) {
      return sliceUtf8(full, maxChars) + '\n\n[... truncated]'
    }
    return full
  }

  async _appendToMarkdown(filePath, line) {
    // C4：用 workspaceLock 包裹 read-modify-write，防止并发写丢失条目。
    // 此前两个并发 write() 后写者覆盖前写者（atomicWrite 只保证单次写原子）。
    // 锁目录用 filePath + '.lock'，避免与真实文件冲突。
    return withWorkspaceLock(filePath + '.lock', async () => {
      const dir = dirname(filePath)
      await mkdir(dir, { recursive: true })

      let existing = ''
      try {
        existing = await readFile(filePath, 'utf-8')
      } catch (err) {
        if (!isMissingFileError(err)) throw wrapMemoryReadError(err, filePath)
      }

      const timestamp = new Date().toISOString().split('T')[0]
      const entry = `${existing ? '\n' : ''}- ${line} (${timestamp})`
      await atomicWriteFile(filePath, existing + entry, 'utf-8')
    })
  }

  close() {
    this.store.close()
  }
}
