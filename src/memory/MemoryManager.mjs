import { readFile, writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { MemoryStore } from './MemoryStore.mjs'
import { projectHash } from './projectHash.mjs'

const TOKEN_BUDGET = 2000

export class MemoryManager {
  constructor(baseDir) {
    this.baseDir = baseDir
    this.store = new MemoryStore(join(baseDir, 'memories.db'))
  }

  async write({ category, content, scope = 'project', projectPath = null }) {
    const projectHashValue = scope === 'project' && projectPath
      ? projectHash(projectPath)
      : null

    const id = this.store.create({
      category,
      content,
      projectHash: projectHashValue,
      sessionId: `manual-${Date.now()}`,
    })

    // Also write to markdown
    if (scope === 'global') {
      await this._appendToMarkdown(
        join(this.baseDir, 'global', 'MEMORY.md'),
        `[${category}] ${content}`
      )
    } else if (projectPath) {
      const mdPath = join(this.baseDir, 'projects', projectHash(projectPath), 'MEMORY.md')
      await this._appendToMarkdown(mdPath, `[${category}] ${content}`)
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
    globals.sort((a, b) => (b.accessCount || 0) - (a.accessCount || 0))
    if (globals.length > 0) {
      parts.push('### User Preferences')
      for (const m of globals) {
        parts.push(`- [${m.category}] ${m.content}`)
        this.store.recordAccess(m.id)
      }
    }

    // Read global markdown file
    try {
      const globalMdPath = join(this.baseDir, 'global', 'MEMORY.md')
      const globalMd = await readFile(globalMdPath, 'utf-8')
      if (globalMd.trim()) {
        if (parts.length === 0) {
          parts.push('### User Preferences')
        }
        parts.push(globalMd)
      }
    } catch {}

    // Project memories
    if (projectPath) {
      const hash = projectHash(projectPath)
      const projectMems = this.store.getByProject(hash)
      projectMems.sort((a, b) => (b.accessCount || 0) - (a.accessCount || 0))
      if (projectMems.length > 0) {
        parts.push('### Project Context')
        for (const m of projectMems) {
          parts.push(`- [${m.category}] ${m.content}`)
          this.store.recordAccess(m.id)
        }
      }

      // Read project markdown file
      try {
        const mdPath = join(this.baseDir, 'projects', projectHash(projectPath), 'MEMORY.md')
        const md = await readFile(mdPath, 'utf-8')
        if (md.trim()) {
          parts.push('### Detailed Notes')
          parts.push(md)
        }
      } catch {}
    }

    const full = parts.join('\n')

    // Truncate to token budget (~4 chars per token)
    const maxChars = TOKEN_BUDGET * 4
    if (full.length > maxChars) {
      return full.slice(0, maxChars) + '\n\n[... truncated]'
    }
    return full
  }

  async _appendToMarkdown(filePath, line) {
    const dir = join(filePath, '..')
    await mkdir(dir, { recursive: true })

    let existing = ''
    try { existing = await readFile(filePath, 'utf-8') } catch {}

    const timestamp = new Date().toISOString().split('T')[0]
    const entry = `${existing ? '\n' : ''}- ${line} (${timestamp})`
    await writeFile(filePath, existing + entry, 'utf-8')
  }

  close() {
    this.store.close()
  }
}