import { isAbsolute, join, relative, resolve } from 'path'

function assertSafeMemorySegment(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} must be a non-empty string`)
  }
  if (value === '.' || value === '..' || !/^[A-Za-z0-9_.-]+$/.test(value)) {
    throw new Error(`${label} contains unsafe characters: ${value}`)
  }
}

function managedPath(baseDir, ...segments) {
  const base = resolve(baseDir)
  const target = resolve(base, ...segments)
  const rel = relative(base, target)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Memory path escapes base directory: ${target}`)
  }
  return target
}

export function memoryDir(baseDir) {
  return baseDir
}

export function checkpointPath(baseDir, sessionId) {
  assertSafeMemorySegment(sessionId, 'Session id')
  return managedPath(baseDir, 'sessions', sessionId, 'checkpoint.md')
}

export function notesPath(baseDir, sessionId) {
  assertSafeMemorySegment(sessionId, 'Session id')
  return managedPath(baseDir, 'sessions', sessionId, 'notes.md')
}

export function tasksDir(baseDir, sessionId) {
  assertSafeMemorySegment(sessionId, 'Session id')
  return managedPath(baseDir, 'sessions', sessionId, 'tasks')
}

export function progressPath(baseDir, sessionId, taskId) {
  assertSafeMemorySegment(sessionId, 'Session id')
  assertSafeMemorySegment(taskId, 'Task id')
  return managedPath(baseDir, 'sessions', sessionId, 'tasks', taskId, 'progress.md')
}

export function globalMemoryPath(baseDir) {
  return join(baseDir, 'global', 'MEMORY.md')
}

export function projectMemoryPath(baseDir, projectHash) {
  return join(baseDir, 'projects', projectHash, 'MEMORY.md')
}
