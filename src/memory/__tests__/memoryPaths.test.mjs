import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { memoryDir, checkpointPath, notesPath, tasksDir, progressPath } from '../memoryPaths.mjs'

describe('memoryPaths', () => {
  const baseDir = '/test/.claude/memory'
  const sessionId = 'ses_abc123'

  it('memoryDir returns correct path', () => {
    const dir = memoryDir(baseDir)
    assert.equal(dir, baseDir)
  })

  it('checkpointPath returns correct path', () => {
    const path = checkpointPath(baseDir, sessionId)
    assert.ok(path.includes(sessionId))
    assert.ok(path.endsWith('checkpoint.md'))
  })

  it('notesPath returns correct path', () => {
    const path = notesPath(baseDir, sessionId)
    assert.ok(path.includes(sessionId))
    assert.ok(path.endsWith('notes.md'))
  })

  it('tasksDir returns correct path', () => {
    const dir = tasksDir(baseDir, sessionId)
    assert.ok(dir.includes(sessionId))
    assert.ok(dir.endsWith('tasks'))
  })

  it('progressPath returns correct path', () => {
    const path = progressPath(baseDir, sessionId, 'T1')
    assert.ok(path.includes(sessionId))
    assert.ok(path.includes('T1'))
    assert.ok(path.endsWith('progress.md'))
  })

  it('allows dotted task ids for nested task progress', () => {
    const path = progressPath(baseDir, sessionId, 'T1.2')
    assert.ok(path.includes('T1.2'))
    assert.ok(path.endsWith('progress.md'))
  })

  it('rejects unsafe session and task ids before composing paths', () => {
    assert.throws(
      () => checkpointPath(baseDir, '../outside'),
      /Session id contains unsafe characters/
    )
    assert.throws(
      () => notesPath(baseDir, 'bad/session'),
      /Session id contains unsafe characters/
    )
    assert.throws(
      () => tasksDir(baseDir, '..'),
      /Session id contains unsafe characters/
    )
    assert.throws(
      () => progressPath(baseDir, sessionId, '..\\outside'),
      /Task id contains unsafe characters/
    )
  })
})
