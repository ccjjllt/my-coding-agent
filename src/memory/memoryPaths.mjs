import { join } from 'path'

export function memoryDir(baseDir) {
  return baseDir
}

export function checkpointPath(baseDir, sessionId) {
  return join(baseDir, 'sessions', sessionId, 'checkpoint.md')
}

export function notesPath(baseDir, sessionId) {
  return join(baseDir, 'sessions', sessionId, 'notes.md')
}

export function tasksDir(baseDir, sessionId) {
  return join(baseDir, 'sessions', sessionId, 'tasks')
}

export function progressPath(baseDir, sessionId, taskId) {
  return join(baseDir, 'sessions', sessionId, 'tasks', taskId, 'progress.md')
}

export function globalMemoryPath(baseDir) {
  return join(baseDir, 'global', 'MEMORY.md')
}

export function projectMemoryPath(baseDir, projectHash) {
  return join(baseDir, 'projects', projectHash, 'MEMORY.md')
}
