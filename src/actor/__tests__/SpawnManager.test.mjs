import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { SpawnManager } from '../SpawnManager.mjs'
import { mkdtempSync, rmSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('SpawnManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'spawn-manager-test-'))
    mkdirSync(join(tempDir, 'sessions'), { recursive: true })
    manager = new SpawnManager(tempDir)
  })

  after(() => {
    manager.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('spawns a subagent', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_1',
      agentType: 'Explore',
      task: 'Search for error handling',
      description: 'Find error patterns',
      contextMode: 'full',
      background: false,
    })
    
    assert.ok(result.actorId)
    assert.ok(result.sessionId)
  })

  it('spawns background subagent', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_2',
      agentType: 'Explore',
      task: 'Background search',
      description: 'Long running task',
      contextMode: 'full',
      background: true,
    })
    
    assert.ok(result.actorId)
  })

  it('gets actor status', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_3',
      agentType: 'Explore',
      task: 'Test task',
      description: 'Test',
      contextMode: 'full',
      background: false,
    })
    
    const status = await manager.getStatus(result.sessionId, result.actorId)
    assert.ok(status)
  })

  it('cancels actor', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_4',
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