import { readFile } from 'fs/promises'
import { join } from 'path'
import { estimateTokens } from './TokenEstimator.mjs'

export class ContextRebuilder {
  constructor(memoryRoot) {
    this.memoryRoot = memoryRoot
  }

  async rebuild(sessionId, model, recentMessages = []) {
    const sections = []
    const tokenBudget = this._getTokenBudget(model)

    // Priority 1: Session checkpoint (highest priority)
    const checkpoint = await this._readFile(
      join(this.memoryRoot, 'sessions', sessionId, 'checkpoint.md')
    )
    if (checkpoint) {
      sections.push({ name: 'Session checkpoint', content: checkpoint, priority: 1 })
    }

    // Priority 2: Project memory
    const projectMemory = await this._readFile(
      join(this.memoryRoot, 'projects', 'global', 'MEMORY.md')
    )
    if (projectMemory) {
      sections.push({ name: 'Project memory', content: projectMemory, priority: 2 })
    }

    // Priority 3: Per-task progress files
    const taskProgress = await this._readTaskProgress(sessionId)
    if (taskProgress) {
      sections.push({ name: 'Task progress', content: taskProgress, priority: 3 })
    }

    // Priority 4: Notes
    const notes = await this._readFile(
      join(this.memoryRoot, 'sessions', sessionId, 'notes.md')
    )
    if (notes) {
      sections.push({ name: 'Session notes', content: notes, priority: 4 })
    }

    // Priority 5: Global memory
    const globalMemory = await this._readFile(
      join(this.memoryRoot, 'global', 'MEMORY.md')
    )
    if (globalMemory) {
      sections.push({ name: 'Global memory', content: globalMemory, priority: 5 })
    }

    // Budget allocation: sort by priority and allocate tokens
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
    } catch {
      return undefined
    }
  }

  async _readTaskProgress(sessionId) {
    const { glob } = await import('glob')
    const pattern = join(this.memoryRoot, 'sessions', sessionId, 'tasks', '*', 'progress.md')
    const files = await glob(pattern)
    if (files.length === 0) return undefined

    const contents = []
    for (const file of files) {
      const content = await this._readFile(file)
      if (content) contents.push(content)
    }
    return contents.length > 0 ? contents.join('\n\n') : undefined
  }

  _allocateBudget(sections, tokenBudget) {
    if (sections.length === 0) return ''

    // Calculate total tokens
    const totalTokens = sections.reduce((sum, s) => sum + estimateTokens(s.content), 0)
    
    if (totalTokens <= tokenBudget) {
      // Everything fits
      return sections.map(s => `## ${s.name}\n${s.content}`).join('\n\n')
    }

    // Need to truncate - allocate proportionally with priority weighting
    const allocated = []
    let remainingBudget = tokenBudget

    for (const section of sections) {
      const sectionTokens = estimateTokens(section.content)
      // Higher priority (lower number) gets proportionally more
      const priorityWeight = 1 / section.priority
      const totalWeight = sections.reduce((sum, s) => sum + (1 / s.priority), 0)
      const share = (priorityWeight / totalWeight) * tokenBudget
      const allocation = Math.min(sectionTokens, Math.floor(share), remainingBudget)
      
      if (allocation <= 0) break

      if (allocation >= sectionTokens) {
        allocated.push(`## ${section.name}\n${section.content}`)
      } else {
        // Truncate proportionally
        const ratio = allocation / sectionTokens
        const charLimit = Math.floor(section.content.length * ratio)
        allocated.push(`## ${section.name}\n${section.content.slice(0, charLimit)}`)
      }
      remainingBudget -= allocation
    }

    return allocated.join('\n\n')
  }
}
