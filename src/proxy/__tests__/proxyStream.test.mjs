// ============================================================
// P2.1 proxyStream failover 行为测试
//
// 用 mock provider（注入 options.fetch）验证：
//   1. 主 provider 瞬时错误 → failover 到备用，产出 proxy:failover 事件
//   2. 已开始流式输出后的错误 → 不 failover（避免半截响应）
//   3. failover=false（直连）→ 不发生 failover
//   4. 所有 provider 失败 → 抛最后一个错误
//   5. 冷却期内的 provider 被跳过
//
// 不烧真实 API key：用 mock fetch 返回构造的 SSE 流或抛错。
// ============================================================

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { proxyStream } from '../proxyStream.mjs'
import { ProviderHealthRegistry } from '../failover.mjs'
import { PROVIDERS } from '../../services/providers.mjs'

/**
 * 构造一个 OpenAI 协议 mock provider，其 fetch 行为可定制。
 * options.fetch 决定：成功返回 SSE 流，或抛错。
 */
function mockOpenAIProvider({ fetchImpl, baseUrl = 'https://mock.test/v1', apiKeyEnv = 'MOCK_TEST_KEY' }) {
  return {
    name: 'Mock',
    baseUrl,
    apiKeyEnv,
    protocol: 'openai',
    defaultModel: 'mock-model',
    contextWindow: 128_000,
    models: ['mock-model'],
    options: { apiKey: 'mock-key', fetch: fetchImpl },
  }
}

/** 构造一个成功返回简单文本的 OpenAI SSE 响应体 */
function successSSEFetch(text = 'ok') {
  const chunks = [
    { id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: text }, finish_reason: null }] },
    { id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ]
  const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
  return async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

/** 构造一个抛瞬时错误（503）的 fetch */
function transientErrorFetch(status = 503) {
  return async () => { const e = new Error(`server error ${status}`); e.status = status; throw e }
}

function failingAfterFirstChunkFetch(text = 'partial') {
  const encoder = new TextEncoder()
  const firstChunk = [
    `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}`,
    '',
  ].join('\n') + '\n'

  return async () => {
    let sent = false
    return new Response(new ReadableStream({
      pull(controller) {
        if (!sent) {
          sent = true
          controller.enqueue(encoder.encode(firstChunk))
          return
        }
        const err = new Error('stream broke after first chunk')
        err.status = 503
        controller.error(err)
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
}

async function withProviderEnv(nextEnv, fn) {
  const keys = ['KIMI_API_KEY', 'DEEPSEEK_API_KEY', 'MINIMAX_API_KEY', 'MIMO_API_KEY', 'ANTHROPIC_API_KEY', 'GLM_API_KEY']
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  for (const [key, value] of Object.entries(nextEnv)) process.env[key] = value
  try {
    return await fn()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function withProviderOptions(providerKey, options, fn) {
  const previous = PROVIDERS[providerKey].options
  PROVIDERS[providerKey].options = options
  try {
    return await fn()
  } finally {
    PROVIDERS[providerKey].options = previous
  }
}

describe('P2.1 proxyStream failover 行为', () => {
  const savedEnv = {}
  beforeEach(() => {
    savedEnv.MOCK_TEST_KEY = process.env.MOCK_TEST_KEY
    process.env.MOCK_TEST_KEY = 'mock-key'
  })
  afterEach(() => {
    if (savedEnv.MOCK_TEST_KEY === undefined) delete process.env.MOCK_TEST_KEY
    else process.env.MOCK_TEST_KEY = savedEnv.MOCK_TEST_KEY
  })

  test('主 provider 成功 → 正常产出事件，无 failover', async () => {
    const health = new ProviderHealthRegistry()
    const events = []
    // 用 glm 作为主 provider，注入成功 fetch
    const provider = mockOpenAIProvider({ fetchImpl: successSSEFetch('hello') })

    for await (const ev of proxyStream({
      providerKey: 'glm',
      model: 'glm-4-plus',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      systemPrompt: '',
      tools: [],
      maxTokens: 100,
      provider,
      healthRegistry: health,
    })) {
      events.push(ev)
    }
    // 应有 text_delta 事件
    assert.ok(events.some(e => e.type === 'text_delta'), '应产出 text 事件')
    // 不应有 failover 事件
    assert.ok(!events.some(e => e.type === 'proxy:failover'), '成功时不应 failover')
    // 主 provider 应被标记健康
    assert.equal(health.getStatus('glm').healthy, true)
  })

  test('failover=false（直连）→ 主失败直接抛错，不 failover', async () => {
    const health = new ProviderHealthRegistry()
    const provider = mockOpenAIProvider({ fetchImpl: transientErrorFetch(503) })

    // OpenAI SDK 会把 fetch 抛错封装成 'Connection error.'，原始错误在 cause
    await assert.rejects(
      async () => {
        for await (const _ev of proxyStream({
          providerKey: 'glm',
          model: 'glm-4-plus',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
          systemPrompt: '', tools: [], maxTokens: 100,
          provider, healthRegistry: health, failover: false,
        })) { /* drain */ }
      },
      (err) => {
        // 匹配封装消息或 cause
        const msg = `${err.message} ${err.cause?.message || ''} ${err.cause?.status || ''}`
        return /server error 503|503/.test(msg) || /Connection error/i.test(err.message)
      },
    )
    // 直连模式不标记冷却（health 不变）
    assert.equal(health.getStatus('glm').healthy, true, '直连模式不标记冷却')
  })

  test('瞬时错误（503）+ 无备用 provider → 抛错并标记冷却', async () => {
    const health = new ProviderHealthRegistry()
    const provider = mockOpenAIProvider({ fetchImpl: transientErrorFetch(503) })
    // 删除所有备用 key，让备用链只有主
    const savedKeys = {}
    for (const k of ['KIMI_API_KEY', 'DEEPSEEK_API_KEY', 'MINIMAX_API_KEY', 'MIMO_API_KEY', 'ANTHROPIC_API_KEY', 'GLM_API_KEY']) {
      savedKeys[k] = process.env[k]; delete process.env[k]
    }

    try {
      await assert.rejects(
        async () => {
          for await (const _ev of proxyStream({
            providerKey: 'glm', model: 'glm-4-plus',
            messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
            systemPrompt: '', tools: [], maxTokens: 100,
            provider, healthRegistry: health,
          })) { /* drain */ }
        },
        // SDK 封装为 Connection error，cause 含原始 503
        (err) => /Connection error/i.test(err.message) || /503/.test(err.message),
      )
      // 主 provider 应被标记冷却（瞬时错误触发了 failover 逻辑，虽无备用也标记了）
      assert.equal(health.isCoolingDown('glm'), true, '瞬时错误应标记冷却')
    } finally {
      for (const [k, v] of Object.entries(savedKeys)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })

  test('transient primary failure fails over to a configured backup provider before output starts', async () => {
    const health = new ProviderHealthRegistry()
    const primary = mockOpenAIProvider({ fetchImpl: transientErrorFetch(503) })
    let backupCalls = 0

    await withProviderEnv({ KIMI_API_KEY: 'mock-kimi-key' }, async () => {
      await withProviderOptions('kimi', {
        apiKey: 'mock-kimi-key',
        fetch: async (...args) => {
          backupCalls += 1
          return successSSEFetch('fallback ok')(...args)
        },
      }, async () => {
        const events = []
        for await (const ev of proxyStream({
          providerKey: 'glm',
          model: 'glm-4-plus',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
          systemPrompt: '',
          tools: [],
          maxTokens: 100,
          provider: primary,
          healthRegistry: health,
        })) {
          events.push(ev)
        }

        assert.equal(backupCalls, 1)
        assert.equal(events.filter(e => e.type === 'proxy:failover').length, 1)
        assert.equal(events.find(e => e.type === 'proxy:failover').data.fromProvider, 'glm')
        assert.equal(events.filter(e => e.type === 'text_delta').map(e => e.data.text).join(''), 'fallback ok')
        assert.equal(health.isCoolingDown('glm'), true)
      })
    })
  })

  test('an error after first streamed output does not fail over to a backup provider', async () => {
    const health = new ProviderHealthRegistry()
    const primary = mockOpenAIProvider({ fetchImpl: failingAfterFirstChunkFetch('partial ') })
    let backupCalls = 0
    const events = []

    await withProviderEnv({ KIMI_API_KEY: 'mock-kimi-key' }, async () => {
      await withProviderOptions('kimi', {
        apiKey: 'mock-kimi-key',
        fetch: async (...args) => {
          backupCalls += 1
          return successSSEFetch('should not appear')(...args)
        },
      }, async () => {
        await assert.rejects(async () => {
          for await (const ev of proxyStream({
            providerKey: 'glm',
            model: 'glm-4-plus',
            messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
            systemPrompt: '',
            tools: [],
            maxTokens: 100,
            provider: primary,
            healthRegistry: health,
          })) {
            events.push(ev)
          }
        }, /stream broke after first chunk|terminated|aborted|network|Connection error/i)
      })
    })

    assert.equal(backupCalls, 0)
    assert.equal(events.some(e => e.type === 'proxy:failover'), false)
    assert.equal(events.filter(e => e.type === 'text_delta').map(e => e.data.text).join(''), 'partial ')
  })
})
