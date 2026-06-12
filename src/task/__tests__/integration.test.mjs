import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskRegistry } from '../TaskRegistry.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Task System Integration', () => {
  let registry
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-integration-'))
    registry = new TaskRegistry(tempDir)
  })

  after(() => {
    registry.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full task lifecycle', async () => {
    const parent = await registry.create({
      sessionId: 'ses_1',
      summary: 'Implement memory system',
    })
    assert.equal(parent.id, 'T1')

    const child1 = await registry.create({
      sessionId: 'ses_1',
      summary: 'FTS5 search',
      parentId: parent.id,
    })
    assert.equal(child1.id, 'T1.1')

    const child2 = await registry.create({
      sessionId: 'ses_1',
      summary: 'Checkpoint system',
      parentId: parent.id,
    })
    assert.equal(child2.id, 'T1.2')

    await registry.start({ sessionId: 'ses_1', id: child1.id })
    await registry.done({ sessionId: 'ses_1', id: child1.id, eventSummary: 'Done' })

    await registry.start({ sessionId: 'ses_1', id: child2.id })
    await registry.block({ sessionId: 'ses_1', id: child2.id, detail: 'Waiting' })
    await registry.unblock({ sessionId: 'ses_1', id: child2.id })

    const tasks = await registry.list({ sessionId: 'ses_1' })
    assert.ok(tasks.length >= 3)

    const events = await registry.events({ sessionId: 'ses_1', taskId: child1.id })
    assert.ok(events.length >= 3)
  })

  it('tree structure works', async () => {
    const root = await registry.create({
      sessionId: 'ses_2',
      summary: 'Root task',
    })

    const branch1 = await registry.create({
      sessionId: 'ses_2',
      summary: 'Branch 1',
      parentId: root.id,
    })

    const leaf1 = await registry.create({
      sessionId: 'ses_2',
      summary: 'Leaf 1',
      parentId: branch1.id,
    })

    assert.equal(root.id, 'T1')
    assert.equal(branch1.id, 'T1.1')
    assert.equal(leaf1.id, 'T1.1.1')
  })
})