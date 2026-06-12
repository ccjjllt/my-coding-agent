import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { Coordinator } from '../Coordinator.mjs'
import { ActorRegistry } from '../../actor/ActorRegistry.mjs'

function fakeRunAgentImpl({ prompt }) {
  // simulate streaming text + completion
  return (async function* () {
    yield { type: 'text_delta', data: { text: 'mock-response for ' + prompt.slice(0, 20) } }
    yield { type: 'agent_complete', data: { output: 'done', toolCalls: 0 } }
  })()
}

describe('Coordinator', () => {
  let dir, coord, registry

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'coord-test-'))
    mkdirSync(dir, { recursive: true })
    registry = new ActorRegistry(join(dir, 'registry'))
    coord = new Coordinator({
      cwd: dir,
      sessionId: 'ses-test',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      runAgentImpl: fakeRunAgentImpl,
    })
  })

  after(() => {
    coord.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('dispatches read-only tasks in parallel and writes notifications', async () => {
    const results = await coord.runTasks([
      { prompt: 'explore A', readOnly: true, agentType: 'general-purpose', description: 'taskA' },
      { prompt: 'explore B', readOnly: true, agentType: 'general-purpose', description: 'taskB' },
    ])
    assert.equal(results.length, 2)
    for (const r of results) {
      assert.equal(r.status, 'idle')
      assert.ok(r.actorId)
      assert.ok(r.notification.includes('<task-notification'))
      assert.ok(r.notification.includes('mock-response'))
    }
  })

  it('persists actor lifecycle to the registry', async () => {
    const actors = await registry.listBySession('ses-test')
    assert.ok(actors.length >= 2)
    for (const a of actors) {
      assert.equal(a.status, 'idle')
    }
  })
})
