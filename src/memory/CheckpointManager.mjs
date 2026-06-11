import { readFile, writeFile, mkdir } from 'fs/promises'
import { dirname } from 'path'
import { checkpointPath } from './memoryPaths.mjs'

export class CheckpointManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async save(sessionId, content) {
    const filePath = checkpointPath(this.baseDir, sessionId)
    await mkdir(dirname(filePath), { recursive: true })

    const markdown = this._toMarkdown(content)
    await writeFile(filePath, markdown, 'utf-8')
  }

  async load(sessionId) {
    const filePath = checkpointPath(this.baseDir, sessionId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch {
      return null
    }
  }

  async loadMarkdown(sessionId) {
    const content = await this.load(sessionId)
    if (!content) return null
    return `# Session Checkpoint\n\n${content}`
  }

  _toMarkdown(content) {
    const sections = []
    if (content.activeIntent) sections.push(`## Active Intent\n\n${content.activeIntent}`)
    if (content.nextAction) sections.push(`## Next Action\n\n${content.nextAction}`)
    if (content.taskTree) sections.push(`## Task Tree\n\n${content.taskTree}`)
    if (content.currentWork) sections.push(`## Current Work\n\n${content.currentWork}`)
    if (content.directives) sections.push(`## Directives\n\n${content.directives}`)
    if (content.learnings) sections.push(`## Learnings\n\n${content.learnings}`)
    if (content.errors) sections.push(`## Errors\n\n${content.errors}`)
    if (content.liveResources) sections.push(`## Live Resources\n\n${content.liveResources}`)
    if (content.designDecisions) sections.push(`## Design Decisions\n\n${content.designDecisions}`)
    if (content.openNotes) sections.push(`## Open Notes\n\n${content.openNotes}`)
    return sections.join('\n\n')
  }
}