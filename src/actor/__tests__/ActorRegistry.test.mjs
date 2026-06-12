import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { ActorRegistry } from '../ActorRegistry.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('ActorRegistry', () => {
  let registry
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'actor-registry-test-'))
    registry = new ActorRegistry(tempDir)
  })

  after(() => {
    registry.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('registers actor with auto-generated ID', async () => {
    const actor = await registry.register({
      sessionId: 'ses_1',
      agent: 'Explore',
      description: 'Search codebase',
      mode: 'subagent',
      contextMode: 'full',
      background: true,
    })

    assert.ok(actor.actorId)
    assert.equal(actor.status, 'pending')
  })

  it('updates actor status', async () => {
    const actor = await registry.register({
      sessionId: 'ses_2',
      agent: 'Explore',
      description: 'Test',
      mode: 'subagent',
      contextMode: 'full',
      background: false,
    })

    await registry.updateStatus('ses_2', actor.actorId, 'running')
    const updated = await registry.get('ses_2', actor.actorId)
    assert.equal(updated.status, 'running')
  })

  it('lists actors by session', async () => {
    await registry.register({
      sessionId: 'ses_3',
      agent: 'Explore',
      description: 'Test',
      mode: 'subagent',
      contextMode: 'full',
      background: false,
    })

    const actors = await registry.listBySession('ses_3')
    assert.ok(actors.length >= 1)
  })

  it('allocates actor IDs', async () => {
    const id1 = await registry.allocateActorId('ses_4', 'Explore')
    const id2 = await registry.allocateActorId('ses_4', 'Explore')

    assert.ok(id1.startsWith('Explore-'))
    assert.ok(id2.startsWith('Explore-'))
    assert.notEqual(id1, id2)
  })

  it('renders for agent', async () => {
    await registry.register({
      sessionId: 'ses_5',
      agent: 'Explore',
      description: 'Test background',
      mode: 'subagent',
      contextMode: 'full',
      background: true,
    })

    const render = await registry.renderForAgent('ses_5')
    assert.ok(render.includes('Explore'))
  })
})
