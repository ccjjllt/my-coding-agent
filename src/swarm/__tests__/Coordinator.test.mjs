import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { Coordinator } from '../Coordinator.mjs'
import { ActorRegistry } from '../../actor/ActorRegistry.mjs'
import { getEventBus } from '../../bus/index.mjs'

const runAgentCalls = []

function fakeRunAgentImpl(params) {
  const { prompt } = params
  runAgentCalls.push(params)
  // simulate streaming text + completion
  return (async function* () {
    yield { type: 'text_delta', data: { text: 'mock-response for ' + prompt.slice(0, 20) } }
    yield { type: 'agent_complete', data: { output: 'done', toolCalls: 0 } }
  })()
}

describe('Coordinator', () => {
  let dir, coord, registry
  let bus

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'coord-test-'))
    mkdirSync(dir, { recursive: true })
    registry = new ActorRegistry(join(dir, 'registry'))
    bus = getEventBus()
    bus.clearLog()
    coord = new Coordinator({
      cwd: dir,
      sessionId: 'ses-test',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      runAgentImpl: fakeRunAgentImpl,
      eventBus: bus,
    })
  })

  after(() => {
    coord.close()
    rmSync(dir, { recursive: true, force: true })
    bus.clearLog()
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

  it('publishes worker lifecycle events for TUI/REPL status', () => {
    assert.ok(bus.getEventLog('coordinator:worker:start').length >= 2)
    assert.ok(bus.getEventLog('coordinator:worker:end').length >= 2)
  })

  it('rejects batches above the 100 worker dispatch limit', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => ({ prompt: `task ${i}`, readOnly: true }))
    await assert.rejects(
      () => coord.runTasks(tooMany),
      /at most 100 worker tasks/,
    )
  })

  it('resolves configured subagents and passes runtime config to workers', async () => {
    runAgentCalls.length = 0
    const configured = new Coordinator({
      cwd: dir,
      sessionId: 'ses-config',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      runAgentImpl: fakeRunAgentImpl,
      eventBus: bus,
      runtimeConfig: {
        agent: {
          'cheap-review': {
            description: 'Cheap review',
            provider: 'mimo',
            model: 'mimo-v2.5-flash',
            prompt: 'Review cheaply.',
            maxTurns: 2,
          },
        },
      },
    })

    try {
      const [result] = await configured.runTasks([
        { prompt: 'review this', readOnly: true, agentType: 'cheap-review' },
      ])

      assert.equal(result.agent, 'cheap-review')
      assert.equal(runAgentCalls[0].agentDef.agentType, 'cheap-review')
      assert.equal(runAgentCalls[0].agentDef.providerKey, 'mimo')
      assert.equal(runAgentCalls[0].agentDef.model, 'mimo-v2.5-flash')
      assert.equal(runAgentCalls[0].config.agent['cheap-review'].model, 'mimo-v2.5-flash')
    } finally {
      configured.close()
    }
  })
})
