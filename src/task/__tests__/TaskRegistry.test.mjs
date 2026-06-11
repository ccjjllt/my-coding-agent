import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskRegistry } from '../TaskRegistry.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('TaskRegistry', () => {
  let registry
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-registry-test-'))
    registry = new TaskRegistry(tempDir)
  })

  after(() => {
    registry.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates task with auto-generated ID', async () => {
    const task = await registry.create({
      sessionId: 'ses_1',
      summary: 'Implement feature',
    })

    assert.equal(task.id, 'T1')
    assert.equal(task.status, 'open')
  })

  it('creates child task with nested ID', async () => {
    const parent = await registry.create({
      sessionId: 'ses_1',
      summary: 'Parent task',
    })

    const child = await registry.create({
      sessionId: 'ses_1',
      summary: 'Child task',
      parentId: parent.id,
    })

    assert.equal(child.id, `${parent.id}.1`)
    assert.equal(child.parentTaskId, parent.id)
  })

  it('lists tasks with status filter', async () => {
    await registry.create({ sessionId: 'ses_2', summary: 'Task 1' })
    await registry.create({ sessionId: 'ses_2', summary: 'Task 2' })

    const all = await registry.list({ sessionId: 'ses_2' })
    assert.ok(all.length >= 2)
  })

  it('starts task', async () => {
    const task = await registry.create({
      sessionId: 'ses_3',
      summary: 'Startable task',
    })

    const started = await registry.start({
      sessionId: 'ses_3',
      id: task.id,
    })

    assert.equal(started.status, 'in_progress')
  })

  it('completes task', async () => {
    const task = await registry.create({
      sessionId: 'ses_4',
      summary: 'Completable task',
    })

    await registry.start({ sessionId: 'ses_4', id: task.id })
    const done = await registry.done({
      sessionId: 'ses_4',
      id: task.id,
      eventSummary: 'Finished',
    })

    assert.equal(done.status, 'done')
  })

  it('gets task events', async () => {
    const task = await registry.create({
      sessionId: 'ses_5',
      summary: 'Event task',
    })

    await registry.start({ sessionId: 'ses_5', id: task.id })
    const events = await registry.events({ sessionId: 'ses_5', taskId: task.id })

    assert.ok(events.length >= 2)
    assert.equal(events[0].kind, 'created')
    assert.equal(events[1].kind, 'started')
  })
})
