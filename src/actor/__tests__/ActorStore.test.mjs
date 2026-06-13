import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { ActorStore } from '../ActorStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('ActorStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'actor-store-test-'))
    store = new ActorStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('registers an actor', () => {
    const actor = store.register({
      sessionId: 'ses_1',
      actorId: 'explore-1',
      mode: 'subagent',
      agent: 'Explore',
      description: 'Search codebase',
      contextMode: 'full',
      background: true,
      lifecycle: 'ephemeral',
    })

    assert.equal(actor.status, 'pending')
    assert.equal(actor.agent, 'Explore')
  })

  it('persists and restores structured tool metadata', () => {
    const actor = store.register({
      sessionId: 'ses_tools',
      actorId: 'explore-tools',
      mode: 'subagent',
      agent: 'Explore',
      tools: [{ name: 'FileRead' }, { name: 'Grep' }],
    })

    assert.deepEqual(actor.tools, [{ name: 'FileRead' }, { name: 'Grep' }])
  })

  it('reports corrupt actor tool JSON with actor, session, and database path', () => {
    store.register({
      sessionId: 'ses_bad_tools',
      actorId: 'explore-bad-tools',
      mode: 'subagent',
      agent: 'Explore',
      tools: ['FileRead'],
    })
    store.updateStatus('ses_bad_tools', 'explore-bad-tools', 'completed')
    store.db.prepare('UPDATE actors SET tools = ? WHERE session_id = ? AND actor_id = ?')
      .run('{bad json', 'ses_bad_tools', 'explore-bad-tools')

    assert.throws(
      () => store.get('ses_bad_tools', 'explore-bad-tools'),
      /Failed to parse actors\.tools JSON for actor explore-bad-tools in session ses_bad_tools at .*test\.db/
    )
  })

  it('updates actor status', () => {
    store.updateStatus('ses_1', 'explore-1', 'running')
    const actor = store.get('ses_1', 'explore-1')
    assert.equal(actor.status, 'running')
  })

  it('lists actors by session', () => {
    const actors = store.listBySession('ses_1')
    assert.ok(actors.length >= 1)
  })

  it('lists active actors', () => {
    const actors = store.listActive()
    assert.ok(actors.length >= 1)
  })

  it('marks orphaned actors', () => {
    const count = store.recoverOrphans()
    assert.ok(count >= 0)
    const actor = store.get('ses_1', 'explore-1')
    assert.equal(actor.status, 'failed')
    assert.equal(actor.result, 'recovered orphaned actor after restart')
  })
})
