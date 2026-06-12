import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CheckpointManager } from '../CheckpointManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('CheckpointManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'checkpoint-test-'))
    manager = new CheckpointManager(tempDir)
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('saves checkpoint', async () => {
    const sessionId = 'ses_test1'
    const content = {
      activeIntent: 'Building memory system',
      nextAction: 'Add FTS5 search',
      taskTree: '- T1: FTS5 (done)\n- T2: Checkpoint (pending)',
      currentWork: 'Implementing checkpoint manager',
    }

    await manager.save(sessionId, content)

    const loaded = await manager.load(sessionId)
    assert.ok(loaded.includes('Building memory system'))
    assert.ok(loaded.includes('Add FTS5 search'))
  })

  it('loads checkpoint as markdown', async () => {
    const sessionId = 'ses_test2'
    await manager.save(sessionId, {
      activeIntent: 'Test intent',
      taskTree: '- T1: Test',
    })

    const markdown = await manager.loadMarkdown(sessionId)
    assert.ok(markdown.includes('# Session Checkpoint'))
    assert.ok(markdown.includes('Test intent'))
  })

  it('returns null for non-existent checkpoint', async () => {
    const loaded = await manager.load('ses_nonexistent')
    assert.equal(loaded, null)
  })
})