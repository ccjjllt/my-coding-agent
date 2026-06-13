import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { Coordinator } from '../Coordinator.mjs'
import { ActorRegistry } from '../../actor/ActorRegistry.mjs'
import { getEventBus } from '../../bus/index.mjs'
import { PermissionContext } from '../../services/permission.mjs'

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

function abortingRunAgentImpl(params) {
  runAgentCalls.push(params)
  return (async function* () {
    yield { type: 'text_delta', data: { text: 'started' } }
    yield { type: 'aborted', data: { reason: params.signal?.reason?.message || 'cancelled' } }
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
    registry.close()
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
      assert.equal(r.status, 'completed')
      assert.ok(r.actorId)
      assert.ok(r.notification.includes('<task-notification'))
      assert.ok(r.notification.includes('mock-response'))
      const transcriptDir = join(dir, '.claude', 'memory', 'actors', r.actorId)
      assert.equal(existsSync(join(transcriptDir, 'transcript.md')), true)
      assert.deepEqual(readdirSync(transcriptDir).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
    }
  })

  it('limits read-only worker concurrency', async () => {
    let active = 0
    let maxActive = 0
    const limited = new Coordinator({
      cwd: dir,
      sessionId: 'ses-limited-concurrency',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      eventBus: bus,
      maxConcurrentWorkers: 2,
      runAgentImpl: params => (async function* () {
        runAgentCalls.push(params)
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise(resolve => setTimeout(resolve, 20))
        yield { type: 'text_delta', data: { text: 'limited ' + params.prompt } }
        active--
        yield { type: 'agent_complete', data: { output: 'done', toolCalls: 0 } }
      })(),
    })

    try {
      const results = await limited.runTasks(
        Array.from({ length: 5 }, (_, i) => ({
          prompt: `limited-${i}`,
          readOnly: true,
          agentType: 'general-purpose',
        })),
      )

      assert.equal(results.length, 5)
      assert.equal(results.every(r => r.status === 'completed'), true)
      assert.equal(maxActive, 2)
    } finally {
      limited.close()
    }
  })

  it('returns mixed read-only and write worker results in input order', async () => {
    const ordered = new Coordinator({
      cwd: dir,
      sessionId: 'ses-result-order',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      eventBus: bus,
      maxConcurrentWorkers: 2,
      runAgentImpl: params => (async function* () {
        runAgentCalls.push(params)
        if (params.prompt === 'read-C') await new Promise(resolve => setTimeout(resolve, 5))
        yield { type: 'text_delta', data: { text: params.prompt } }
        yield { type: 'agent_complete', data: { output: 'done', toolCalls: 0 } }
      })(),
    })

    try {
      const results = await ordered.runTasks([
        { prompt: 'read-A', readOnly: true, agentType: 'general-purpose' },
        { prompt: 'write-B', readOnly: false, agentType: 'general-purpose' },
        { prompt: 'read-C', readOnly: true, agentType: 'general-purpose' },
      ])

      assert.deepEqual(results.map(r => r.output), ['read-A', 'write-B', 'read-C'])
    } finally {
      ordered.close()
    }
  })

  it('persists actor lifecycle to the registry', async () => {
    const actors = await registry.listBySession('ses-test')
    assert.ok(actors.length >= 2)
    for (const a of actors) {
      assert.equal(a.status, 'completed')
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

  it('passes the parent permission context to worker agents', async () => {
    runAgentCalls.length = 0
    const permissionCtx = new PermissionContext('acceptEdits', {
      denyRules: [{
        ruleBehavior: 'deny',
        ruleValue: { toolName: 'Bash', ruleContent: 'rm -rf *' },
      }],
    })
    const secured = new Coordinator({
      cwd: dir,
      sessionId: 'ses-permission-inherit',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      runAgentImpl: fakeRunAgentImpl,
      eventBus: bus,
      permissionCtx,
    })

    try {
      const [result] = await secured.runTasks([
        { prompt: 'respect parent permissions', readOnly: true, agentType: 'general-purpose' },
      ])

      assert.equal(result.status, 'completed')
      assert.strictEqual(runAgentCalls[0].permissionCtx, permissionCtx)
    } finally {
      secured.close()
    }
  })

  it('loads configured agent definitions once per coordinator batch', async () => {
    runAgentCalls.length = 0
    let loadCount = 0
    const cached = new Coordinator({
      cwd: dir,
      sessionId: 'ses-agent-cache',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      runAgentImpl: fakeRunAgentImpl,
      eventBus: bus,
      agentLoaderFactory: () => ({
        async load() {
          loadCount++
          return [{
            name: 'cached-review',
            description: 'Cached review',
            provider: 'mimo',
            model: 'mimo-v2.5-flash',
            prompt: 'Review with cached config.',
            maxTurns: 2,
          }]
        },
      }),
    })

    try {
      const results = await cached.runTasks([
        { prompt: 'cached A', readOnly: true, agentType: 'cached-review' },
        { prompt: 'cached B', readOnly: true, agentType: 'cached-review' },
        { prompt: 'cached C', readOnly: false, agentType: 'cached-review' },
      ])

      assert.equal(results.length, 3)
      assert.equal(results.every(r => r.status === 'completed'), true)
      assert.equal(loadCount, 1)
      assert.equal(runAgentCalls.length, 3)
    } finally {
      cached.close()
    }
  })

  it('reports agent definition load failures as worker failures without rejecting the batch', async () => {
    runAgentCalls.length = 0
    const broken = new Coordinator({
      cwd: dir,
      sessionId: 'ses-agent-load-failure',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      runAgentImpl: fakeRunAgentImpl,
      eventBus: bus,
      agentLoaderFactory: () => ({
        async load() {
          throw new Error('bad agent config')
        },
      }),
    })

    try {
      const results = await broken.runTasks([
        { prompt: 'broken config', readOnly: true, agentType: 'custom-broken' },
        { prompt: 'still reported', readOnly: false, agentType: 'custom-broken' },
      ])

      assert.equal(results.length, 2)
      assert.deepEqual(results.map(r => r.status), ['failed', 'failed'])
      assert.match(results[0].error, /agent definition resolution failed: bad agent config/)
      assert.match(results[1].error, /agent definition resolution failed: bad agent config/)
      assert.equal(runAgentCalls.length, 0)
      assert.ok(bus.getEventLog('coordinator:worker:error').some(ev => ev.data.error.includes('bad agent config')))
    } finally {
      broken.close()
    }
  })

  it('fails a worker explicitly when transcript initialization cannot create its directory', async () => {
    runAgentCalls.length = 0
    const blockedDir = mkdtempSync(join(tmpdir(), 'coord-bad-transcript-'))
    const blockedMemory = join(blockedDir, '.claude', 'memory')
    mkdirSync(blockedMemory, { recursive: true })
    writeFileSync(join(blockedMemory, 'actors'), 'not a directory', 'utf-8')
    const badRegistry = new ActorRegistry(join(blockedDir, 'registry'))
    const bad = new Coordinator({
      cwd: blockedDir,
      sessionId: 'ses-bad-transcript',
      baseDir: blockedMemory,
      registry: badRegistry,
      runAgentImpl: fakeRunAgentImpl,
      eventBus: bus,
    })

    try {
      const [result] = await bad.runTasks([
        { prompt: 'should fail before runAgent', readOnly: false, agentType: 'general-purpose' },
      ])
      const actor = await badRegistry.get('ses-bad-transcript', result.actorId)

      assert.equal(runAgentCalls.length, 0)
      assert.equal(result.status, 'failed')
      assert.match(result.error, /transcript initialization failed/)
      assert.equal(actor.status, 'failed')
      assert.match(actor.result, /transcript initialization failed/)
      assert.ok(result.notification.includes('status="failed"'))
      assert.ok(bus.getEventLog('coordinator:worker:error').some(ev => ev.data.actorId === result.actorId))
    } finally {
      bad.close()
      badRegistry.close()
      rmSync(blockedDir, { recursive: true, force: true })
    }
  })

  it('fails a worker explicitly when transcript append fails mid-stream', async () => {
    runAgentCalls.length = 0
    const appendFailDir = mkdtempSync(join(tmpdir(), 'coord-append-fail-'))
    const appendFailMemory = join(appendFailDir, '.claude', 'memory')
    const appendFailRegistry = new ActorRegistry(join(appendFailDir, 'registry'))
    const appendFailRunAgent = params => {
      runAgentCalls.push(params)
      return (async function* () {
        const actorsDir = join(appendFailMemory, 'actors')
        const [actorId] = readdirSync(actorsDir)
        const transcriptPath = join(actorsDir, actorId, 'transcript.md')
        rmSync(transcriptPath, { force: true })
        mkdirSync(transcriptPath)
        yield { type: 'text_delta', data: { text: 'cannot be appended' } }
        yield { type: 'agent_complete', data: { output: 'should not complete' } }
      })()
    }
    const appendFail = new Coordinator({
      cwd: appendFailDir,
      sessionId: 'ses-append-fail',
      baseDir: appendFailMemory,
      registry: appendFailRegistry,
      runAgentImpl: appendFailRunAgent,
      eventBus: bus,
    })

    try {
      const [result] = await appendFail.runTasks([
        { prompt: 'fail while appending transcript', readOnly: false, agentType: 'general-purpose' },
      ])
      const actor = await appendFailRegistry.get('ses-append-fail', result.actorId)

      assert.equal(runAgentCalls.length, 1)
      assert.equal(result.status, 'failed')
      assert.match(result.error, /transcript append failed/)
      assert.equal(actor.status, 'failed')
      assert.match(actor.result, /transcript append failed/)
      assert.ok(bus.getEventLog('coordinator:worker:error').some(ev => ev.data.actorId === result.actorId))
    } finally {
      appendFail.close()
      appendFailRegistry.close()
      rmSync(appendFailDir, { recursive: true, force: true })
    }
  })

  it('returns cancelled results without spawning workers when already aborted', async () => {
    runAgentCalls.length = 0
    const controller = new AbortController()
    controller.abort(new Error('parent stopped'))
    const aborted = new Coordinator({
      cwd: dir,
      sessionId: 'ses-aborted',
      baseDir: join(dir, '.claude', 'memory'),
      registry,
      runAgentImpl: fakeRunAgentImpl,
      eventBus: bus,
      signal: controller.signal,
    })

    try {
      const results = await aborted.runTasks([
        { prompt: 'do not run', readOnly: true, agentType: 'general-purpose' },
      ])

      assert.equal(results.length, 1)
      assert.equal(results[0].status, 'cancelled')
      assert.match(results[0].error, /parent stopped/)
      assert.equal(runAgentCalls.length, 0)
      assert.ok(results[0].notification.includes('status="cancelled"'))
    } finally {
      aborted.close()
    }
  })

  it('passes cancellation signals to running workers and persists cancelled status', async () => {
    runAgentCalls.length = 0
    const controller = new AbortController()
    const cancellingRegistry = new ActorRegistry(join(dir, 'registry-cancelling'))
    const cancelling = new Coordinator({
      cwd: dir,
      sessionId: 'ses-cancel-running',
      baseDir: join(dir, '.claude', 'memory'),
      registry: cancellingRegistry,
      runAgentImpl: abortingRunAgentImpl,
      eventBus: bus,
      signal: controller.signal,
    })

    try {
      controller.abort(new Error('user abort'))
      const [result] = await cancelling.runTasks([
        { prompt: 'cancel running worker', readOnly: false, agentType: 'general-purpose' },
      ])

      assert.equal(result.status, 'cancelled')
      assert.equal(runAgentCalls.length, 0)
    } finally {
      cancelling.close()
      cancellingRegistry.close()
    }

    runAgentCalls.length = 0
    const liveController = new AbortController()
    const liveRegistry = new ActorRegistry(join(dir, 'registry-live-cancel'))
    const live = new Coordinator({
      cwd: dir,
      sessionId: 'ses-cancel-midstream',
      baseDir: join(dir, '.claude', 'memory'),
      registry: liveRegistry,
      runAgentImpl: abortingRunAgentImpl,
      eventBus: bus,
      signal: liveController.signal,
    })

    try {
      const [result] = await live.runTasks([
        { prompt: 'worker abort event', readOnly: false, agentType: 'general-purpose' },
      ])
      const actor = await liveRegistry.get('ses-cancel-midstream', result.actorId)

      assert.equal(runAgentCalls[0].signal, liveController.signal)
      assert.equal(result.status, 'cancelled')
      assert.equal(actor.status, 'cancelled')
      assert.ok(bus.getEventLog('coordinator:worker:cancelled').length >= 1)
    } finally {
      live.close()
      liveRegistry.close()
    }
  })
})
