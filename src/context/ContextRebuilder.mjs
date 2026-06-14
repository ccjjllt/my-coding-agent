import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import { estimateTokens, truncateToEstimatedTokens } from './TokenEstimator.mjs'
import { TaskRegistry } from '../task/TaskRegistry.mjs'
import { projectHash } from '../memory/projectHash.mjs'
import { checkpointPath, notesPath, progressPath, tasksDir } from '../memory/memoryPaths.mjs'

function isMissingFile(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
}

export class ContextRebuilder {
  constructor(memoryRoot, options = {}) {
    this.memoryRoot = memoryRoot
    this.cwd = options.cwd || process.cwd()
  }

  async rebuild(sessionId, model, recentMessages = []) {
    const sections = []
    const tokenBudget = this._getTokenBudget(model)

    const checkpoint = await this._readFile(checkpointPath(this.memoryRoot, sessionId))
    if (checkpoint) sections.push({ name: 'Session checkpoint', content: checkpoint, priority: 1 })

    const projectMemory = await this._readProjectMemory()
    if (projectMemory) sections.push({ name: 'Project memory', content: projectMemory, priority: 2 })

    const taskProgress = await this._readTaskProgress(sessionId)
    if (taskProgress) sections.push({ name: 'Task progress', content: taskProgress, priority: 3 })

    const taskList = await this.loadTaskProgress(sessionId, tokenBudget * 0.2)
    if (taskList) sections.push({ name: 'Task list', content: taskList, priority: 4 })

    const notes = await this._readFile(notesPath(this.memoryRoot, sessionId))
    if (notes) sections.push({ name: 'Session notes', content: notes, priority: 5 })

    const globalMemory = await this._readFile(join(this.memoryRoot, 'global', 'MEMORY.md'))
    if (globalMemory) sections.push({ name: 'Global memory', content: globalMemory, priority: 6 })

    sections.sort((a, b) => a.priority - b.priority)
    return this._allocateBudget(sections, tokenBudget)
  }

  _getTokenBudget(model) {
    const contextWindow = model.contextWindow || 120000
    const outputReserve = Math.min(model.maxOutputTokens || 8192, 20000)
    const compactionBuffer = 20000
    return Math.max(0, contextWindow - outputReserve - compactionBuffer)
  }

  async _readFile(filePath) {
    try {
      return await readFile(filePath, 'utf-8')
    } catch (err) {
      if (isMissingFile(err)) return undefined
      throw new Error(`Failed to read context file ${filePath}: ${err.message}`, { cause: err })
    }
  }

  async _readProjectMemory() {
    const hash = projectHash(this.cwd)
    const scoped = await this._readFile(join(this.memoryRoot, 'projects', hash, 'MEMORY.md'))
    if (scoped) return scoped
    // 兜底：项目级缺失时读全局 MEMORY.md。
    // 此前误用 'projects/global/MEMORY.md'（不存在），应为 'global/MEMORY.md'
    // （与 buildSystemPrompt 的 globalMdPath、MemoryManager 写入路径一致）。
    return this._readFile(join(this.memoryRoot, 'global', 'MEMORY.md'))
  }

  async _readTaskProgress(sessionId) {
    const sessionTasksDir = tasksDir(this.memoryRoot, sessionId)
    let entries
    try {
      entries = await readdir(sessionTasksDir, { withFileTypes: true })
    } catch (err) {
      if (isMissingFile(err)) return undefined
      throw new Error(`Failed to list task progress files for session ${sessionId}: ${err.message}`, { cause: err })
    }

    const contents = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const file = progressPath(this.memoryRoot, sessionId, entry.name)
      const content = await this._readFile(file)
      if (content) contents.push(content)
    }
    return contents.length > 0 ? contents.join('\n\n') : undefined
  }

  async loadTaskProgress(sessionId, budget) {
    let registry
    try {
      // 此前用 join(this.memoryRoot, 'tasks')（与 sessions/<id>/tasks 不相交，
      // 恒读空）。改为按会话作用域的 tasksDir，与 tasksDir/progressPath 一致。
      registry = new TaskRegistry(tasksDir(this.memoryRoot, sessionId))
      const tasks = await registry.list({ sessionId })
      if (tasks.length === 0) return null

      const statusLabels = {
        open: 'open',
        in_progress: 'in_progress',
        blocked: 'blocked',
        done: 'done',
        abandoned: 'abandoned',
      }

      const lines = tasks.map(t => {
        const status = statusLabels[t.status] || t.status || 'unknown'
        const parent = t.parentId ? ` (parent: ${t.parentId})` : ''
        return `- ${t.id} [${status}] - ${t.summary}${parent}`
      })

      const text = lines.join('\n')
      if (estimateTokens(text) > budget) {
        return truncateToEstimatedTokens(text, budget, '\n\n[Truncated]')
      }

      return text
    } catch (err) {
      throw new Error(`Failed to load task progress for session ${sessionId}: ${err.message}`, { cause: err })
    } finally {
      registry?.close()
    }
  }

  _allocateBudget(sections, tokenBudget) {
    if (sections.length === 0) return ''

    const totalTokens = sections.reduce((sum, section) => sum + estimateTokens(section.content), 0)
    if (totalTokens <= tokenBudget) {
      return sections.map(section => `## ${section.name}\n${section.content}`).join('\n\n')
    }

    const allocated = []
    let remainingBudget = tokenBudget
    const totalWeight = sections.reduce((sum, section) => sum + (1 / section.priority), 0)

    for (const section of sections) {
      const sectionTokens = estimateTokens(section.content)
      const priorityWeight = 1 / section.priority
      const share = (priorityWeight / totalWeight) * tokenBudget
      const allocation = Math.min(sectionTokens, Math.floor(share), remainingBudget)
      if (allocation <= 0) break

      if (allocation >= sectionTokens) {
        allocated.push(`## ${section.name}\n${section.content}`)
      } else {
        allocated.push(`## ${section.name}\n${truncateToEstimatedTokens(section.content, allocation)}`)
      }
      remainingBudget -= allocation
    }

    return allocated.join('\n\n')
  }
}
