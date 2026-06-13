import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { SpawnManager } from '../SpawnManager.mjs'
import { existsSync, mkdtempSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'fs'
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
