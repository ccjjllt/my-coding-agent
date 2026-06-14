import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

import { QueryEngine, resetAutoEvolutionStateForTests } from './QueryEngine.mjs'
import { createUserMessage, createAssistantMessage, createToolResultMessage } from './messageUtils.mjs'
import { getEventBus } from '../bus/index.mjs'

function openAIProviderForText(text) {
  const chunks = [
    {
      id: 'chatcmpl-query-engine-goal',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
    },
    {
      id: 'chatcmpl-query-engine-goal',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    },
  ]
  const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
  return {
    name: 'Mock OpenAI',
    baseUrl: 'https://example.test/v1',
    apiKeyEnv: 'MOCK_OPENAI_KEY',
    protocol: 'openai',
    defaultModel: 'mock-model',
    contextWindow: 120000,
    options: {
      apiKey: 'mock-key',
      fetch: async () => new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    },
  }
}

describe('QueryEngine maintenance hooks', () => {
  let dir
  let bus

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'query-engine-test-'))
    bus = getEventBus()
    bus.clearLog()
    resetAutoEvolutionStateForTests()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    bus.clearLog()
    resetAutoEvolutionStateForTests()
  })

  function makeEngine(options = {}) {
    return new QueryEngine({
      tools: [],
      cwd: dir,
      model: 'test-model',
      providerKey: 'test',
      provider: { name: 'test', contextWindow: 120000 },
      sessionId: options.sessionId || 'ses-test',
      ...options,
    })
  }

  it('saves a session-scoped checkpoint after a turn', async () => {
    // A6：AutoCheckpoint 默认每 5 轮或压力≥0.8 才保存。本测试用 CHOVY_CHECKPOINT_EVERY=1
    // 强制每轮保存。AutoCheckpoint.shouldCheckpoint 内部 turnCount 从 0 自增，
    // 触发条件是 turnCount > interval，故 interval=1 时第 2 次调用首次触发。
    const prev = process.env.CHOVY_CHECKPOINT_EVERY
    process.env.CHOVY_CHECKPOINT_EVERY = '1'
    try {
      const engine = makeEngine({ sessionId: 'ses-maint' })
      engine.messages.push(createUserMessage('Implement durable context.'))
      engine.messages.push(createAssistantMessage([{ type: 'text', text: 'Durable context implemented.' }]))
      engine.stats.turnCount = 1

      // 第一次调用（turnCount→1，1>1=false，不保存）；第二次（2>1=true，保存）
      await engine._saveCheckpoint('test')
      assert.equal(await engine._saveCheckpoint('test'), true)

      const checkpoint = await readFile(join(dir, '.chovy', 'memory', 'sessions', 'ses-maint', 'checkpoint.md'), 'utf-8')
      assert.ok(checkpoint.includes('Implement durable context.'))
      assert.ok(checkpoint.includes('Durable context implemented.'))
      assert.equal(bus.getEventLog('checkpoint:saved').length, 1)
    } finally {
      if (prev === undefined) delete process.env.CHOVY_CHECKPOINT_EVERY
      else process.env.CHOVY_CHECKPOINT_EVERY = prev
    }
  })

  it('invalidates persistent memory context after turn maintenance', async () => {
    const engine = makeEngine({ sessionId: 'ses-memory-invalidate' })
    engine._memoryContext = 'stale project memory'
    engine._systemPrompt = 'stale prompt'
    engine.messages.push(createUserMessage('Remember this architecture decision.'))
    engine.stats.turnCount = 1

    await engine._afterTurnMaintenance('memory-write')

    assert.equal(engine._memoryContext, undefined)
    assert.equal(engine._systemPrompt, null)
    const events = bus.getEventLog('memory:context:invalidated')
    assert.equal(events.length, 1)
    assert.equal(events[0].data.sessionId, 'ses-memory-invalidate')
    assert.equal(events[0].data.reason, 'memory-write')
  })

  it('schedules automatic Dream and Distill on configured turn intervals', () => {
    const calls = []
    const engine = makeEngine({
      sessionId: 'ses-evolve',
      autoDream: { enabled: true, everyTurns: 2, minIntervalMs: 0 },
      autoDistill: { enabled: true, everyTurns: 4, minIntervalMs: 0 },
      autoEvolutionManagers: {
        dream: () => ({ run: async () => { calls.push('dream'); return { success: true } }, close() {} }),
        distill: () => ({ run: async () => { calls.push('distill'); return { success: true } }, close() {} }),
      },
    })
    engine.stats.turnCount = 4

    const triggered = engine._maybeTriggerSelfEvolution('test')

    assert.deepEqual(triggered, { dream: true, distill: true })
    assert.equal(bus.getEventLog('dream:auto:start').length, 1)
    assert.equal(bus.getEventLog('distill:auto:start').length, 1)
  })

  it('deduplicates automatic Dream across engines for the same workspace', async () => {
    let release
    const running = new Promise(resolve => { release = resolve })
    const managerFactory = () => ({
      run: async () => {
        await running
        return { success: true }
      },
      close() {},
    })
    const first = makeEngine({
      sessionId: 'ses-evolve-a',
      autoDream: { enabled: true, everyTurns: 1, minIntervalMs: 0 },
      autoDistill: { enabled: false },
      autoEvolutionManagers: { dream: managerFactory },
    })
    const second = makeEngine({
      sessionId: 'ses-evolve-b',
      autoDream: { enabled: true, everyTurns: 1, minIntervalMs: 0 },
      autoDistill: { enabled: false },
      autoEvolutionManagers: { dream: managerFactory },
    })
    first.stats.turnCount = 1
    second.stats.turnCount = 1

    assert.deepEqual(first._maybeTriggerSelfEvolution('test'), { dream: true, distill: false })
    assert.deepEqual(second._maybeTriggerSelfEvolution('test'), { dream: false, distill: false })

    const skips = bus.getEventLog('dream:auto:skip')
    assert.equal(skips.length, 1)
    assert.equal(skips[0].data.skipReason, 'already-running')
    assert.equal(bus.getEventLog('dream:auto:start').length, 1)

    release()
    await new Promise(resolve => setTimeout(resolve, 0))
  })

  it('throttles automatic Dream after a recent workspace run', async () => {
    const managerFactory = () => ({ run: async () => ({ success: true }), close() {} })
    const first = makeEngine({
      sessionId: 'ses-throttle-a',
      autoDream: { enabled: true, everyTurns: 1, minIntervalMs: 10_000 },
      autoDistill: { enabled: false },
      autoEvolutionManagers: { dream: managerFactory },
    })
    const second = makeEngine({
      sessionId: 'ses-throttle-b',
      autoDream: { enabled: true, everyTurns: 1, minIntervalMs: 10_000 },
      autoDistill: { enabled: false },
      autoEvolutionManagers: { dream: managerFactory },
    })
    first.stats.turnCount = 1
    second.stats.turnCount = 1

    assert.deepEqual(first._maybeTriggerSelfEvolution('test'), { dream: true, distill: false })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(second._maybeTriggerSelfEvolution('test'), { dream: false, distill: false })

    const skips = bus.getEventLog('dream:auto:skip')
    assert.equal(skips.length, 1)
    assert.equal(skips[0].data.skipReason, 'throttled')
    assert.equal(typeof skips[0].data.nextEligibleAt, 'number')
  })

  it('publishes memory recall errors without blocking prompt construction', async () => {
    mkdirSync(join(dir, '.chovy'), { recursive: true })
    writeFileSync(join(dir, '.chovy', 'memory'), 'not a directory')

    const engine = makeEngine({ sessionId: 'ses-memory-error' })
    engine.messages.push(createUserMessage('recall durable memory for this task'))

    const prompt = await engine.buildSystemPrompt()

    assert.equal(typeof prompt, 'string')
    assert.ok(prompt.length > 0)
    const events = bus.getEventLog('memory:recall:error')
    const recallEvent = events.find(e => e.data.error.includes('Failed to list memory directory'))
    assert.ok(recallEvent)
    assert.equal(recallEvent.data.cwd, dir)
    assert.equal(recallEvent.data.path, join(dir, '.chovy', 'memory'))
  })

  it('publishes persistent memory context errors without blocking prompt construction', async () => {
    mkdirSync(join(dir, '.chovy'), { recursive: true })
    writeFileSync(join(dir, '.chovy', 'memory'), 'not a directory')

    const engine = makeEngine({ sessionId: 'ses-persistent-memory-error' })
    engine._sessionContext = null
    engine._smartContext = null

    const prompt = await engine.buildSystemPrompt()

    assert.equal(typeof prompt, 'string')
    assert.ok(prompt.length > 0)
    const events = bus.getEventLog('memory:context:error')
    const event = events.find(e => e.data.source === 'persistent-memory')
    assert.ok(event)
    assert.equal(event.data.cwd, dir)
    assert.equal(event.data.code, 'EEXIST')
    assert.equal(event.data.path, join(dir, '.chovy', 'memory'))
  })

  it('publishes session context errors without blocking prompt construction', async () => {
    const sessionId = 'ses-session-context-error'
    const notesPath = join(dir, '.chovy', 'memory', 'sessions', sessionId, 'notes.md')
    mkdirSync(notesPath, { recursive: true })

    const engine = makeEngine({ sessionId })
    engine._memoryContext = null
    engine._smartContext = null

    const prompt = await engine.buildSystemPrompt()

    assert.equal(typeof prompt, 'string')
    assert.ok(prompt.length > 0)
    const events = bus.getEventLog('memory:context:error')
    const event = events.find(e => e.data.source === 'session-context')
    assert.ok(event)
    assert.equal(event.data.cwd, dir)
    assert.equal(event.data.sessionId, sessionId)
    assert.equal(event.data.code, 'EISDIR')
    assert.equal(event.data.path, notesPath)
  })

  it('publishes smart context errors without blocking prompt construction', async () => {
    mkdirSync(join(dir, '.chovy', 'memory'), { recursive: true })
    // A9：loadTaskProgress 现在读 sessions/<sessionId>/tasks（tasksDir）。
    // 在该会话作用域路径放置一个"非目录"文件触发 EEXIST/ENOTDIR 错误。
    const sessionId = 'ses-smart-context-error'
    const tasksPath = join(dir, '.chovy', 'memory', 'sessions', sessionId, 'tasks')
    mkdirSync(join(dir, '.chovy', 'memory', 'sessions', sessionId), { recursive: true })
    writeFileSync(tasksPath, 'not a task directory')

    const engine = makeEngine({ sessionId })
    engine._memoryContext = null
    engine._sessionContext = null

    const prompt = await engine.buildSystemPrompt()

    assert.equal(typeof prompt, 'string')
    assert.ok(prompt.length > 0)
    const events = bus.getEventLog('memory:context:error')
    const event = events.find(e => e.data.source === 'smart-context')
    assert.ok(event)
    assert.equal(event.data.cwd, dir)
    assert.equal(event.data.sessionId, sessionId)
  })

  it('publishes goal judge errors without failing the completed turn', async () => {
    const engine = makeEngine({
      sessionId: 'ses-goal-judge-error',
      provider: openAIProviderForText('Done for now.'),
      model: 'mock-model',
    })
    try {
      engine.setGoal('All release checks are proven', { maxReact: 2 })
      engine._goalJudge = {
        async evaluate() {
          const err = new Error('judge provider unavailable')
          err.code = 'EJUDGE'
          throw err
        },
      }

      const events = []
      for await (const event of engine.submitMessage('continue goal')) {
        events.push(event)
      }

      assert.equal(events.some(e => e.type === 'turn_complete'), true)
      assert.equal(events.some(e => e.type === 'goal_continue'), false)

      const judgeEvents = bus.getEventLog('goal:judge:error')
      assert.equal(judgeEvents.length, 1)
      assert.equal(judgeEvents[0].data.cwd, dir)
      assert.equal(judgeEvents[0].data.sessionId, 'ses-goal-judge-error')
      assert.equal(judgeEvents[0].data.condition, 'All release checks are proven')
      assert.equal(judgeEvents[0].data.react, 1)
      assert.equal(judgeEvents[0].data.maxReact, 2)
      assert.equal(judgeEvents[0].data.error, 'judge provider unavailable')
      assert.equal(judgeEvents[0].data.code, 'EJUDGE')
    } finally {
      await engine.close()
    }
  })

  it('deletes an entire tool-using turn without leaving orphan tool results', () => {
    const engine = makeEngine({ sessionId: 'ses-delete-turn' })
    engine.messages.push(
      createUserMessage('first prompt'),
      createAssistantMessage([
        { type: 'tool_use', id: 'toolu_1', name: 'FileRead', input: { file_path: 'README.md' } },
      ]),
      createToolResultMessage('toolu_1', 'README contents'),
      createAssistantMessage([{ type: 'text', text: 'first answer' }]),
      createUserMessage('second prompt'),
      createAssistantMessage([{ type: 'text', text: 'second answer' }]),
    )

    assert.equal(engine.deleteTurn(1), true)

    assert.deepEqual(engine.messages.map(m => [m.role, m.content[0].type]), [
      ['user', 'text'],
      ['assistant', 'text'],
    ])
    assert.equal(engine.messages[0].content[0].text, 'second prompt')
    assert.equal(engine.messages.some(m => m.content?.[0]?.type === 'tool_result'), false)
  })

  it('keeps compaction summaries out of mutable runtime history', async () => {
    const engine = makeEngine({
      sessionId: 'ses-compact-history',
      provider: openAIProviderForText('summary of old context'),
      model: 'mock-model',
    })
    for (let i = 1; i <= 4; i++) {
      engine.messages.push(
        createUserMessage(`prompt ${i}`),
        createAssistantMessage([{ type: 'text', text: `answer ${i}` }]),
      )
    }

    assert.equal(await engine._autoCompact(engine.getNormalizedMessages(), { keepTurns: 1 }), true)

    assert.equal(engine.compactSummary, 'summary of old context')
    assert.deepEqual(engine.messages.map(m => m.content[0].text), ['prompt 4', 'answer 4'])
    assert.equal(engine.messages.some(m => typeof m.content === 'string'), false)
    assert.equal(engine.messages.some(m => m.content?.[0]?.text?.includes('Conversation Summary')), false)
    assert.equal(engine.deleteTurn(1), true)
    assert.equal(engine.messages.length, 0)
  })

  it('does not trim runtime history when compaction produces no summary', async () => {
    const engine = makeEngine({
      sessionId: 'ses-empty-compact',
      provider: openAIProviderForText(''),
      model: 'mock-model',
    })
    for (let i = 1; i <= 4; i++) {
      engine.messages.push(
        createUserMessage(`prompt ${i}`),
        createAssistantMessage([{ type: 'text', text: `answer ${i}` }]),
      )
    }

    const before = engine.messages.map(m => m.content[0].text)

    assert.equal(await engine._autoCompact(engine.getNormalizedMessages(), { keepTurns: 1 }), false)
    assert.equal(engine.compactSummary, null)
    assert.deepEqual(engine.messages.map(m => m.content[0].text), before)
  })
})
