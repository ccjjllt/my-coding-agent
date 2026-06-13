import { readFile } from 'fs/promises'
import { checkpointPath } from './memoryPaths.mjs'
import { atomicWriteFile } from './atomicWrite.mjs'

function isMissingFileError(err) {
  return err?.code === 'ENOENT'
}

function wrapCheckpointReadError(err, filePath) {
  const wrapped = new Error(`Failed to read checkpoint file ${filePath}: ${err.message}`)
  wrapped.cause = err
  wrapped.path = filePath
  if (err?.code) wrapped.code = err.code
  return wrapped
}

export const MAX_CHECKPOINT_BYTES = 64 * 1024
export const CHECKPOINT_SECTION_LIMITS = {
  activeIntent: 8 * 1024,
  nextAction: 4 * 1024,
  taskTree: 10 * 1024,
  currentWork: 24 * 1024,
  directives: 8 * 1024,
  learnings: 8 * 1024,
  errors: 8 * 1024,
  liveResources: 6 * 1024,
  designDecisions: 8 * 1024,
  openNotes: 6 * 1024,
}

function byteLength(text) {
  return Buffer.byteLength(String(text || ''), 'utf8')
}

function truncateUtf8(value, maxBytes) {
  const text = String(value || '')
  if (byteLength(text) <= maxBytes) return { text, truncated: false }

  let used = 0
  let out = ''
  for (const ch of text) {
    const bytes = Buffer.byteLength(ch, 'utf8')
    if (used + bytes > maxBytes) break
    out += ch
    used += bytes
  }
  return { text: out, truncated: true }
}

function section(title, value, maxBytes) {
  if (!value) return null
  const truncated = truncateUtf8(value, maxBytes)
  const suffix = truncated.truncated ? `\n\n[truncated to ${maxBytes} bytes]` : ''
  return `## ${title}\n\n${truncated.text}${suffix}`
}

export class CheckpointManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async save(sessionId, content) {
    const filePath = checkpointPath(this.baseDir, sessionId)
    const markdown = this._toMarkdown(content)
    await atomicWriteFile(filePath, markdown, 'utf-8')
  }

  async load(sessionId) {
    const filePath = checkpointPath(this.baseDir, sessionId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch (err) {
      if (!isMissingFileError(err)) throw wrapCheckpointReadError(err, filePath)
      return null
    }
  }

  async loadMarkdown(sessionId) {
    const content = await this.load(sessionId)
    if (!content) return null
    return `# Session Checkpoint\n\n${content}`
  }

  _toMarkdown(content) {
    if (typeof content === 'string') {
      return truncateUtf8(content, MAX_CHECKPOINT_BYTES).text
    }

    const source = content && typeof content === 'object' ? content : {}
    const sections = [
      section('Active Intent', source.activeIntent, CHECKPOINT_SECTION_LIMITS.activeIntent),
      section('Next Action', source.nextAction, CHECKPOINT_SECTION_LIMITS.nextAction),
      section('Task Tree', source.taskTree, CHECKPOINT_SECTION_LIMITS.taskTree),
      section('Current Work', source.currentWork, CHECKPOINT_SECTION_LIMITS.currentWork),
      section('Directives', source.directives, CHECKPOINT_SECTION_LIMITS.directives),
      section('Learnings', source.learnings, CHECKPOINT_SECTION_LIMITS.learnings),
      section('Errors', source.errors, CHECKPOINT_SECTION_LIMITS.errors),
      section('Live Resources', source.liveResources, CHECKPOINT_SECTION_LIMITS.liveResources),
      section('Design Decisions', source.designDecisions, CHECKPOINT_SECTION_LIMITS.designDecisions),
      section('Open Notes', source.openNotes, CHECKPOINT_SECTION_LIMITS.openNotes),
    ].filter(Boolean)

    const markdown = sections.join('\n\n')
    if (byteLength(markdown) <= MAX_CHECKPOINT_BYTES) return markdown

    const critical = sections.slice(0, 2).join('\n\n')
    const remainingBytes = Math.max(0, MAX_CHECKPOINT_BYTES - byteLength(critical) - 64)
    const rest = truncateUtf8(sections.slice(2).join('\n\n'), remainingBytes)
    return [critical, rest.text, '[checkpoint truncated to release size budget]'].filter(Boolean).join('\n\n')
  }
}
