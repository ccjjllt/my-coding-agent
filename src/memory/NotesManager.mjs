import { readFile, unlink } from 'fs/promises'
import { notesPath } from './memoryPaths.mjs'
import { atomicWriteFile } from './atomicWrite.mjs'

function isMissingFileError(err) {
  return err?.code === 'ENOENT'
}

function wrapNotesError(operation, err, filePath) {
  const wrapped = new Error(`Failed to ${operation} notes file ${filePath}: ${err.message}`)
  wrapped.cause = err
  wrapped.path = filePath
  if (err?.code) wrapped.code = err.code
  return wrapped
}

export class NotesManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async write(sessionId, content) {
    const filePath = notesPath(this.baseDir, sessionId)
    let existing = ''
    try {
      existing = await readFile(filePath, 'utf-8')
    } catch (err) {
      if (!isMissingFileError(err)) throw wrapNotesError('read', err, filePath)
    }

    const separator = existing ? '\n\n' : ''
    await atomicWriteFile(filePath, existing + separator + content, 'utf-8')
  }

  async read(sessionId) {
    const filePath = notesPath(this.baseDir, sessionId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch (err) {
      if (!isMissingFileError(err)) throw wrapNotesError('read', err, filePath)
      return ''
    }
  }

  async clear(sessionId) {
    const filePath = notesPath(this.baseDir, sessionId)
    try {
      await unlink(filePath)
    } catch (err) {
      if (!isMissingFileError(err)) throw wrapNotesError('clear', err, filePath)
    }
  }
}
