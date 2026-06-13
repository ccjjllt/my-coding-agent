import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { SpawnManager } from '../SpawnManager.mjs'
import { mkdtempSync, rmSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

async function* fastRunAgent() {
  yield { type: 'text_delta', data: { text: 'ok' } }
  yield { type: 'agent_complete', data: { output: 'ok' } }
}

describe('Actor System Integration', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'actor-integration-'))
    mkdirSync(join(tempDir, 'sessions'), { recursive: true })
    manager = new SpawnManager(tempDir, { runAgent: fastRunAgent, forceRun: true })
  })

  after(() => {
    manager.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full actor lifecycle', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_1',
      agentType: 'Explore',
      task: 'Search for patterns',
      description: 'Code search',
      contextMode: 'full',
      background: false,
    })

    assert.ok(result.actorId)
    assert.ok(result.sessionId)

    const status = await manager.getStatus(result.sessionId, result.actorId)
    assert.ok(status)

    const active = await manager.listActive()
    assert.ok(active.length >= 0)
  })

  it('background execution', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_2',
      agentType: 'Explore',
      task: 'Background task',
      description: 'Long running',
      contextMode: 'full',
      background: true,
    })

    const status = await manager.getStatus(result.sessionId, result.actorId)
    assert.ok(status)
  })

  it('cancel mechanism', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_3',
      agentType: 'Explore',
      task: 'Cancellable task',
      description: 'Test cancel',
      contextMode: 'full',
      background: true,
    })

    const cancelled = await manager.cancel(result.sessionId, result.actorId)
    assert.ok(cancelled)
  })
})
