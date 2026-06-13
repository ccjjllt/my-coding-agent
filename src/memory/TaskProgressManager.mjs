import { readFile } from 'fs/promises'
import { progressPath } from './memoryPaths.mjs'
import { atomicWriteFile } from './atomicWrite.mjs'

function isMissingFileError(err) {
  return err?.code === 'ENOENT'
}

function wrapProgressReadError(err, filePath) {
  const wrapped = new Error(`Failed to read task progress file ${filePath}: ${err.message}`)
  wrapped.cause = err
  return wrapped
}

export class TaskProgressManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async create(sessionId, taskId, summary) {
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    const markdown = this._toMarkdown({ summary, status: 'pending', steps: [] })
    await atomicWriteFile(filePath, markdown, 'utf-8')
  }

  async read(sessionId, taskId) {
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch (err) {
      if (!isMissingFileError(err)) throw wrapProgressReadError(err, filePath)
      return null
    }
  }

  async updateStatus(sessionId, taskId, status) {
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    const existing = await this.read(sessionId, taskId)
    if (!existing) return false

    const parsed = this._parseMarkdown(existing)
    parsed.status = status
    const markdown = this._toMarkdown(parsed)
    await atomicWriteFile(filePath, markdown, 'utf-8')
    return true
  }

  async addStep(sessionId, taskId, step) {
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    const existing = await this.read(sessionId, taskId)
    if (!existing) return false

    const parsed = this._parseMarkdown(existing)
    parsed.steps.push(step)
    const markdown = this._toMarkdown(parsed)
    await atomicWriteFile(filePath, markdown, 'utf-8')
    return true
  }

  _toMarkdown(content) {
    const sections = []
    if (content.summary) sections.push(`## Summary\n\n${content.summary}`)
    if (content.status) sections.push(`Status: ${content.status}`)
    if (content.steps && content.steps.length > 0) {
      sections.push(`## Steps\n\n${content.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`)
    }
    return sections.join('\n\n')
  }

  _parseMarkdown(markdown) {
    const content = { summary: '', status: 'pending', steps: [] }

    const summaryMatch = markdown.match(/## Summary\n\n(.+?)(?=\n\n|$)/s)
    if (summaryMatch) content.summary = summaryMatch[1].trim()

    const statusMatch = markdown.match(/Status: (.+)/)
    if (statusMatch) content.status = statusMatch[1].trim()

    const stepsMatch = markdown.match(/## Steps\n\n([\s\S]*?)(?=\n\n|$)/)
    if (stepsMatch) {
      const stepLines = stepsMatch[1].split('\n').filter(l => l.trim())
      content.steps = stepLines.map(l => l.replace(/^\d+\.\s*/, '').trim())
    }

    return content
  }
}
