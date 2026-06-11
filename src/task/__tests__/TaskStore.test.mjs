import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskStore } from '../TaskStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('TaskStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-store-test-'))
    store = new TaskStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates a task', () => {
    const task = store.create({
      sessionId: 'ses_1',
      summary: 'Implement FTS5',
      parentId: null,
      owner: 'agent',
    })

    assert.equal(task.id, 'T1')
    assert.equal(task.status, 'open')
    assert.equal(task.summary, 'Implement FTS5')
  })

  it('creates child task', () => {
    const child = store.create({
      sessionId: 'ses_1',
      summary: 'Create FTS5 table',
      parentId: 'T1',
      owner: 'agent',
    })

    assert.equal(child.id, 'T1.1')
    assert.equal(child.parentTaskId, 'T1')
  })

  it('lists tasks', () => {
    const tasks = store.list({ sessionId: 'ses_1' })
    assert.ok(tasks.length >= 2)
  })

  it('gets task by id', () => {
    const task = store.get({ sessionId: 'ses_1', id: 'T1' })
    assert.ok(task)
    assert.equal(task.summary, 'Implement FTS5')
  })

  it('updates task status', () => {
    store.start({ sessionId: 'ses_1', id: 'T1', owner: 'agent' })
    const task = store.get({ sessionId: 'ses_1', id: 'T1' })
    assert.equal(task.status, 'in_progress')
  })

  it('records events', () => {
    const events = store.events({ sessionId: 'ses_1', taskId: 'T1' })
    assert.ok(events.length >= 1)
    assert.equal(events[0].kind, 'created')
  })
})
