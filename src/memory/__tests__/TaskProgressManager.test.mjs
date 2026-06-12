import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskProgressManager } from '../TaskProgressManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('TaskProgressManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'progress-test-'))
    manager = new TaskProgressManager(tempDir)
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates task progress', async () => {
    const sessionId = 'ses_test1'
    await manager.create(sessionId, 'T1', 'Implement FTS5')
    
    const progress = await manager.read(sessionId, 'T1')
    assert.ok(progress.includes('Implement FTS5'))
    assert.ok(progress.includes('Status: pending'))
  })

  it('updates task status', async () => {
    const sessionId = 'ses_test2'
    await manager.create(sessionId, 'T2', 'Test task')
    await manager.updateStatus(sessionId, 'T2', 'in_progress')
    
    const progress = await manager.read(sessionId, 'T2')
    assert.ok(progress.includes('Status: in_progress'))
  })

  it('adds progress step', async () => {
    const sessionId = 'ses_test3'
    await manager.create(sessionId, 'T3', 'Step task')
    await manager.addStep(sessionId, 'T3', 'Step 1 completed')
    
    const progress = await manager.read(sessionId, 'T3')
    assert.ok(progress.includes('Step 1 completed'))
  })

  it('returns null for non-existent task', async () => {
    const progress = await manager.read('ses_nonexistent', 'T999')
    assert.equal(progress, null)
  })
})