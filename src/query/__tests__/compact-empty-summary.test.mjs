// Q1 + Q2 修复验证：空摘要自动压缩不死循环 + 熔断器 clear() 复位。
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { QueryEngine } from '../QueryEngine.mjs'
import { createUserMessage, createAssistantMessage } from '../messageUtils.mjs'
import { getCircuitBreakerStatus } from '../../compact/autoCompact.mjs'
import { getEventBus } from '../../bus/index.mjs'

/**
 * 一个总是返回"空文本"的 mock provider：无论问什么，stream 只发空 delta + stop。
 * 用它模拟 summarize 模型只输出 think 标签 / 流被中断导致空摘要的场景。
 */
function emptyTextProvider() {
  const chunks = [
    { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: '' }, finish_reason: null }] },
    { id: 'c2', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ]
  const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
  return {
    name: 'Empty Mock',
    baseUrl: 'https://example.test/v1',
    apiKeyEnv: 'MOCK_EMPTY_KEY',
    protocol: 'openai',
    defaultModel: 'empty-model',
    contextWindow: 4000,
    options: {
      apiKey: 'mock-key',
      fetch: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    },
  }
}

describe('Q1: empty-summary auto-compact does not infinite-loop', () => {
  let dir
  let bus
  let savedWindow
  let engine

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'q1-empty-summary-'))
    bus = getEventBus()
    bus.clearLog()
    // 强制一个较小的有效上下文窗口，使少量消息即触发自动压缩但不阻塞。
    // threshold = effective - 13000；blockingLimit = effective - 3000。
    // 测试在空目录构建的 system prompt 会把 token 计到 ~5200，故取 10000：
    // threshold= -3000（任何正 token 命中 compact），blockingLimit= 7000（> 5200 不阻塞）。
    savedWindow = process.env.AUTO_COMPACT_WINDOW
    process.env.AUTO_COMPACT_WINDOW = '10000'
  })

  afterEach(async () => {
    // 先关闭引擎持有的 SQLite 句柄，再删目录，避免 Windows EPERM。
    try { if (engine) await engine.close() } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
    bus.clearLog()
    if (savedWindow === undefined) delete process.env.AUTO_COMPACT_WINDOW
    else process.env.AUTO_COMPACT_WINDOW = savedWindow
  })

  it('stops the loop after the circuit breaker trips instead of spinning forever', async () => {
    const provider = emptyTextProvider()
    engine = new QueryEngine({
      tools: [],
      cwd: dir,
      model: 'empty-model',
      providerKey: 'test',
      provider,
      sessionId: 'ses-q1',
      maxTurns: 50, // 若 Q1 未修，会持续 compact 到 maxTurns
    })

    // 堆足够多的消息，使 tokenCount 超过阈值但低于 blockingLimit。
    for (let i = 0; i < 20; i++) {
      engine.messages.push(createUserMessage(`turn-${i}-`.repeat(60)))
      engine.messages.push(createAssistantMessage([{ type: 'text', text: `reply-${i}-`.repeat(60) }]))
    }

    const events = []
    for await (const ev of engine.submitMessage('continue')) {
      events.push(ev)
      // 安全护栏：若 Q1 未修，30 次 compact_failed 即判失败并中断。
      if (events.filter(e => e.type === 'compact_failed').length > 30) {
        throw new assert.AssertionError({ message: 'Q1 regression: compact looped >30 times without tripping breaker' })
      }
    }
    const failed = events.filter(e => e.type === 'compact_failed')
    // 熔断器在连续 3 次失败后跳闸，最后一次 compact_failed 带 reason:'circuit_breaker' 并退出循环。
    assert.ok(failed.length <= 3, `expected at most 3 compact_failed events before breaker trips, got ${failed.length}`)
    assert.ok(failed.length >= 1, 'expected at least one compact_failed event')

    const last = failed[failed.length - 1]
    assert.equal(last.data.reason, 'circuit_breaker', 'last compact_failed should indicate circuit_breaker trip')

    // 熔断器应已禁用。
    assert.equal(getCircuitBreakerStatus(engine._autoCompactState).disabled, true)
  })
})

describe('Q2: circuit breaker resets on clear()', () => {
  let dir
  let bus

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'q2-cb-reset-'))
    bus = getEventBus()
    bus.clearLog()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    bus.clearLog()
  })

  it('clear() re-enables compaction after a disabling failure streak', () => {
    const engine = new QueryEngine({
      tools: [],
      cwd: dir,
      model: 'test-model',
      providerKey: 'test',
      provider: { name: 'test', contextWindow: 120000 },
      sessionId: 'ses-q2',
    })

    // 手动把熔断器推到 disabled 状态。
    const state = engine._autoCompactState
    state.circuitBreaker.consecutiveFailures = 3
    state.circuitBreaker.disabled = true
    assert.equal(getCircuitBreakerStatus(state).disabled, true)

    engine.clear()

    // Q2 修复：clear() 应复位熔断器，否则一次抖动会永久禁用压缩。
    assert.equal(getCircuitBreakerStatus(engine._autoCompactState).disabled, false)
    assert.equal(engine._autoCompactState.circuitBreaker.consecutiveFailures, 0)
  })
})
