import { readFile, unlink } from 'fs/promises'
import { notesPath } from './memoryPaths.mjs'
import { atomicWriteFile } from './atomicWrite.mjs'

export class NotesManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async write(sessionId, content) {
    const filePath = notesPath(this.baseDir, sessionId)
    let existing = ''
    try {
      existing = await readFile(filePath, 'utf-8')
    } catch {
      // file doesn't exist yet
    }

    const separator = existing ? '\n\n' : ''
    await atomicWriteFile(filePath, existing + separator + content, 'utf-8')
  }

  async read(sessionId) {
    const filePath = notesPath(this.baseDir, sessionId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch {
      return ''
    }
  }

  async clear(sessionId) {
    const filePath = notesPath(this.baseDir, sessionId)
    try {
      await unlink(filePath)
    } catch {
      // file doesn't exist, nothing to clear
    }
  }
}
