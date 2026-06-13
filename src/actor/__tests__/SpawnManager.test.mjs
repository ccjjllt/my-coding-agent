import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { SpawnManager } from '../SpawnManager.mjs'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function* fastRunAgent() {
  yield { type: 'text_delta', data: { text: 'ok' } }
  yield { type: 'agent_complete', data: { output: 'ok' } }
}

async function waitFor(fn, timeoutMs = 1000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const value = await fn()
    if (value) return value
    await delay(10)
  }
  throw new Error('timed out waiting for condition')
}

describe('SpawnManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'spawn-manager-test-'))
    mkdirSync(join(tempDir, 'sessions'), { recursive: true })
    manager = new SpawnManager(tempDir, { runAgent: fastRunAgent, forceRun: true })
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
    assert.equal(result.status, 'completed')
    const actor = await manager.getStatus(result.sessionId, result.actorId)
    assert.equal(actor.status, 'completed')
    const transcriptDir = join(tempDir, 'actors-transcripts', result.sessionId, result.actorId)
    assert.equal(existsSync(join(transcriptDir, 'transcript.md')), true)
    assert.deepEqual(readdirSync(transcriptDir).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
  })

  it('fails explicitly instead of pretending to run when no provider is configured', async () => {
    const noProviderDir = tempDir + '-no-provider'
    const originalKeys = {
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      MIMO_API_KEY: process.env.MIMO_API_KEY,
      DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
      GLM_API_KEY: process.env.GLM_API_KEY,
      KIMI_API_KEY: process.env.KIMI_API_KEY,
      MINIMAX_API_KEY: process.env.MINIMAX_API_KEY,
    }
    for (const key of Object.keys(originalKeys)) delete process.env[key]

    const noProvider = new SpawnManager(noProviderDir, { runAgent: fastRunAgent })
    try {
      const result = await noProvider.spawn({
        sessionId: 'ses_no_provider',
        agentType: 'Explore',
        task: 'Should not pretend to run',
        description: 'No provider failure',
        contextMode: 'full',
        background: false,
      })

      assert.equal(result.status, 'failed')
      assert.match(result.error, /No provider configured/)
      const actor = await noProvider.getStatus(result.sessionId, result.actorId)
      assert.equal(actor.status, 'failed')
      assert.match(actor.result, /No provider configured/)
    } finally {
      noProvider.close()
      rmSync(noProviderDir, { recursive: true, force: true })
      for (const [key, value] of Object.entries(originalKeys)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  it('fails explicitly when the actor transcript cannot be initialized', async () => {
    const badTranscriptDir = tempDir + '-bad-transcripts'
    writeFileSync(badTranscriptDir, 'not a directory')
    const broken = new SpawnManager(tempDir + '-broken-transcript-manager', {
      actorRoot: badTranscriptDir,
      runAgent: fastRunAgent,
      forceRun: true,
    })

    try {
      const result = await broken.spawn({
        sessionId: 'ses_bad_transcript',
        agentType: 'Explore',
        task: 'Should not silently lose transcript',
        description: 'Bad transcript path',
        contextMode: 'full',
        background: false,
      })

      assert.equal(result.status, 'failed')
      assert.match(result.error, /transcript initialization failed/)
      const actor = await broken.getStatus(result.sessionId, result.actorId)
      assert.equal(actor.status, 'failed')
      assert.match(actor.result, /transcript initialization failed/)
    } finally {
      broken.close()
      rmSync(badTranscriptDir, { force: true })
      rmSync(tempDir + '-broken-transcript-manager', { recursive: true, force: true })
    }
  })

  it('records tool events in actor transcripts', async () => {
    const runAgent = async function* () {
      yield { type: 'text_delta', data: { text: 'before tool' } }
      yield { type: 'tool_use_start', data: { name: 'FileRead' } }
      yield { type: 'tool_result', data: { output: 'tool output' } }
      yield { type: 'agent_complete', data: { output: 'done' } }
    }
    const toolDir = tempDir + '-tool-transcript'
    const toolManager = new SpawnManager(toolDir, { runAgent, forceRun: true })

    try {
      const result = await toolManager.spawn({
        sessionId: 'ses_tool_transcript',
        agentType: 'Explore',
        task: 'Record tool transcript',
        description: 'Tool transcript',
        contextMode: 'full',
        background: false,
      })
      const transcriptPath = join(toolDir, 'actors-transcripts', result.sessionId, result.actorId, 'transcript.md')
      const transcript = readFileSync(transcriptPath, 'utf-8')

      assert.equal(result.status, 'completed')
      assert.match(transcript, /before tool/)
      assert.match(transcript, /\[tool_use: FileRead\]/)
      assert.match(transcript, /\[tool_result\] tool output/)
    } finally {
      toolManager.close()
      rmSync(toolDir, { recursive: true, force: true })
    }
  })

  it('fails explicitly when the actor transcript cannot be appended mid-stream', async () => {
    const appendFailDir = tempDir + '-append-fail'
    const runAgent = async function* () {
      const actorRoot = join(appendFailDir, 'actors-transcripts', 'ses_append_fail')
      const [actorId] = readdirSync(actorRoot)
      const transcriptPath = join(actorRoot, actorId, 'transcript.md')
      rmSync(transcriptPath, { force: true })
      mkdirSync(transcriptPath)
      yield { type: 'tool_use_start', data: { name: 'FileRead' } }
      yield { type: 'agent_complete', data: { output: 'should not complete' } }
    }
    const appendFailManager = new SpawnManager(appendFailDir, { runAgent, forceRun: true })

    try {
      const result = await appendFailManager.spawn({
        sessionId: 'ses_append_fail',
        agentType: 'Explore',
        task: 'Append should fail',
        description: 'Append failure',
        contextMode: 'full',
        background: false,
      })
      const actor = await appendFailManager.getStatus(result.sessionId, result.actorId)

      assert.equal(result.status, 'failed')
      assert.match(result.error, /transcript append failed/)
      assert.equal(actor.status, 'failed')
      assert.match(actor.result, /transcript append failed/)
    } finally {
      appendFailManager.close()
      rmSync(appendFailDir, { recursive: true, force: true })
    }
  })

  it('fails explicitly when the terminal actor status cannot be persisted', async () => {
    const terminalFailDir = tempDir + '-terminal-status-fail'
    const terminalFailManager = new SpawnManager(terminalFailDir, {
      runAgent: async function* () {
        yield { type: 'text_delta', data: { text: 'done' } }
        terminalFailManager.registry.close()
        yield { type: 'agent_complete', data: { output: 'done' } }
      },
      forceRun: true,
    })

    try {
      const result = await terminalFailManager.spawn({
        sessionId: 'ses_terminal_status_fail',
        agentType: 'Explore',
        task: 'Terminal status should not be silently lost',
        description: 'Terminal status failure',
        contextMode: 'full',
        background: false,
      })

      assert.equal(result.status, 'failed')
      assert.equal(result.output, 'done')
      assert.equal(result.statusPersistenceError, true)
      assert.match(result.error, /Failed to persist actor .+ status "completed"/)
    } finally {
      terminalFailManager.close()
      rmSync(terminalFailDir, { recursive: true, force: true })
    }
  })

  it('fails explicitly when the actor turn start cannot be persisted', async () => {
    const turnFailDir = tempDir + '-turn-start-fail'
    let runCalled = false
    const turnFailManager = new SpawnManager(turnFailDir, {
      runAgent: async function* () {
        runCalled = true
        yield { type: 'text_delta', data: { text: 'should not run' } }
      },
      forceRun: true,
    })
    const originalUpdateTurn = turnFailManager.registry.updateTurn.bind(turnFailManager.registry)
    turnFailManager.registry.updateTurn = async (...args) => {
      await originalUpdateTurn(...args)
      throw new Error('turn database unavailable')
    }

    try {
      const result = await turnFailManager.spawn({
        sessionId: 'ses_turn_start_fail',
        agentType: 'Explore',
        task: 'Turn start should not be silently lost',
        description: 'Turn start failure',
        contextMode: 'full',
        background: false,
      })
      const actor = await turnFailManager.getStatus(result.sessionId, result.actorId)

      assert.equal(result.status, 'failed')
      assert.equal(result.turnPersistenceError, true)
      assert.equal(runCalled, false)
      assert.match(result.error, /Failed to persist actor .+ turn start/)
      assert.match(result.error, /turn database unavailable/)
      assert.equal(actor.status, 'failed')
      assert.match(actor.result, /Failed to persist actor .+ turn start/)
    } finally {
      turnFailManager.close()
      rmSync(turnFailDir, { recursive: true, force: true })
    }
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

  it('passes runtime and permission context through to the subagent runner', async () => {
    let captured = null
    const contextDir = tempDir + '-runner-context'
    const markerPermissionCtx = { mode: 'acceptEdits' }
    const markerProvider = { name: 'Mock Provider' }
    const runtimeConfig = { provider: { mock: { apiKey: 'test-key' } } }
    const runAgent = async function* (params) {
      captured = params
      yield { type: 'text_delta', data: { text: 'context ok' } }
      yield { type: 'agent_complete', data: { output: 'context ok' } }
    }
    const contextManager = new SpawnManager(contextDir, { runAgent, forceRun: true })

    try {
      const parentMessages = [{ role: 'user', content: 'parent context' }]
      const result = await contextManager.spawn({
        sessionId: 'ses_runner_context',
        agentType: 'Explore',
        task: 'Check inherited context',
        description: 'Runner context',
        contextMode: 'full',
        background: false,
        cwd: contextDir,
        parentMessages,
        parentModel: 'mock-model',
        provider: markerProvider,
        providerKey: 'mock',
        runtimeConfig,
        permissionCtx: markerPermissionCtx,
      })

      assert.equal(result.status, 'completed')
      assert.equal(captured.cwd, contextDir)
      assert.strictEqual(captured.parentMessages, parentMessages)
      assert.equal(captured.parentModel, 'mock-model')
      assert.strictEqual(captured.provider, markerProvider)
      assert.equal(captured.providerKey, 'mock')
      assert.strictEqual(captured.config, runtimeConfig)
      assert.strictEqual(captured.permissionCtx, markerPermissionCtx)
    } finally {
      contextManager.close()
      rmSync(contextDir, { recursive: true, force: true })
    }
  })

  it('cancels actor', async () => {
    let startedResolve
    const started = new Promise(resolve => { startedResolve = resolve })
    const runAgent = async function* ({ signal }) {
      startedResolve()
      if (!signal.aborted) {
        await new Promise(done => signal.addEventListener('abort', done, { once: true }))
      }
      yield { type: 'aborted', data: { reason: signal.reason?.message || 'cancelled' } }
    }
    const cancelDir = tempDir + '-cancel-running'
    const cancelManager = new SpawnManager(cancelDir, { runAgent, forceRun: true })

    try {
      const result = await cancelManager.spawn({
        sessionId: 'ses_4',
        agentType: 'Explore',
        task: 'Cancellable task',
        description: 'Test cancel',
        contextMode: 'full',
        background: true,
      })
      await started

      const cancelled = await cancelManager.cancel(result.sessionId, result.actorId)
      assert.equal(cancelled, true)
    } finally {
      cancelManager.close()
      rmSync(cancelDir, { recursive: true, force: true })
    }
  })

  it('does not rewrite terminal actors when cancel is requested late', async () => {
    const completedDir = tempDir + '-cancel-completed'
    const completedManager = new SpawnManager(completedDir, { runAgent: fastRunAgent, forceRun: true })

    try {
      const result = await completedManager.spawn({
        sessionId: 'ses_completed_cancel',
        agentType: 'Explore',
        task: 'Already complete',
        description: 'Late cancel',
        contextMode: 'full',
        background: false,
      })

      const cancelled = await completedManager.cancel(result.sessionId, result.actorId)
      const actor = await completedManager.getStatus(result.sessionId, result.actorId)
      assert.equal(cancelled, false)
      assert.equal(actor.status, 'completed')
    } finally {
      completedManager.close()
      rmSync(completedDir, { recursive: true, force: true })
    }
  })

  it('cleans up abort controllers after foreground and background runs finish', async () => {
    const cleanupDir = tempDir + '-controller-cleanup'
    const cleanupManager = new SpawnManager(cleanupDir, { runAgent: fastRunAgent, forceRun: true })

    try {
      const foreground = await cleanupManager.spawn({
        sessionId: 'ses_cleanup_fg',
        agentType: 'Explore',
        task: 'Foreground cleanup',
        description: 'Foreground cleanup',
        contextMode: 'full',
        background: false,
      })
      assert.equal(foreground.status, 'completed')
      assert.equal(cleanupManager._abortControllers.size, 0)

      const background = await cleanupManager.spawn({
        sessionId: 'ses_cleanup_bg',
        agentType: 'Explore',
        task: 'Background cleanup',
        description: 'Background cleanup',
        contextMode: 'full',
        background: true,
      })
      assert.equal(background.status, 'running')
      await cleanupManager.waitForIdle()
      assert.equal(cleanupManager._abortControllers.size, 0)
    } finally {
      cleanupManager.close()
      rmSync(cleanupDir, { recursive: true, force: true })
    }
  })

  it('aborts a long-running background subagent when cancelled', async () => {
    let receivedSignal = null
    let startedResolve
    const started = new Promise(resolve => { startedResolve = resolve })
    const runAgent = async function* ({ signal }) {
      receivedSignal = signal
      startedResolve()
      yield { type: 'text_delta', data: { text: 'started' } }
      if (!signal.aborted) {
        await new Promise(done => signal.addEventListener('abort', done, { once: true }))
      }
      const reason = signal.reason?.message || 'aborted'
      yield { type: 'aborted', data: { reason } }
    }
    const longRunningDir = tempDir + '-long-running'
    const longRunning = new SpawnManager(longRunningDir, { runAgent, forceRun: true })

    try {
      const result = await longRunning.spawn({
        sessionId: 'ses_long_cancel',
        agentType: 'Explore',
        task: 'Long cancellable task',
        description: 'Long cancel',
        contextMode: 'full',
        background: true,
      })
      await started
      assert.equal(receivedSignal?.aborted, false)

      const cancelled = await longRunning.cancel(result.sessionId, result.actorId)
      assert.equal(cancelled, true)
      assert.equal(receivedSignal.aborted, true)
      assert.match(receivedSignal.reason?.message || '', /cancelled/)

      const status = await waitFor(async () => {
        const actor = await longRunning.getStatus(result.sessionId, result.actorId)
        return actor?.status === 'cancelled' ? actor : null
      })
      assert.equal(status.result, 'cancelled mid-run')
    } finally {
      longRunning.close()
      rmSync(longRunningDir, { recursive: true, force: true })
    }
  })
})
