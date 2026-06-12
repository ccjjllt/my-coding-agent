// ============================================================
// Provider resolution tests
// ============================================================

import { describe, it } from 'node:test'
import assert from 'node:assert'
import { findConfiguredProvider, resolveProvider, streamWithProvider } from './providers.mjs'

describe('Provider resolution', () => {
  it('resolves provider/model references and applies provider options', () => {
    const resolved = resolveProvider('mimo/mimo-v2.5-flash', {
      provider: {
        mimo: {
          options: {
            apiKey: 'config-key',
            baseURL: 'https://example.com/v1',
            timeout: 1234,
            chunkTimeout: 5678,
            unknownOption: true,
          },
        },
      },
    })

    assert.strictEqual(resolved.providerKey, 'mimo')
    assert.strictEqual(resolved.model, 'mimo-v2.5-flash')
    assert.strictEqual(resolved.provider.baseUrl, 'https://example.com/v1')
    assert.strictEqual(resolved.provider.options.apiKey, 'config-key')
    assert.strictEqual(resolved.provider.options.timeout, 1234)
    assert.strictEqual(resolved.provider.options.chunkTimeout, 5678)
    assert.strictEqual(resolved.provider.options.unknownOption, undefined)
  })

  it('finds providers configured only through config apiKey', () => {
    const previous = process.env.MIMO_API_KEY
    delete process.env.MIMO_API_KEY
    try {
      const resolved = findConfiguredProvider({
        provider: {
          mimo: { options: { apiKey: 'from-config' } },
        },
      })

      assert.ok(resolved)
      assert.strictEqual(resolved.providerKey, 'mimo')
      assert.strictEqual(resolved.provider.options.apiKey, 'from-config')
    } finally {
      if (previous === undefined) delete process.env.MIMO_API_KEY
      else process.env.MIMO_API_KEY = previous
    }
  })

  it('honors disabled_providers before matching by model name', () => {
    assert.throws(
      () => resolveProvider('mimo/mimo-v2.5-pro', { disabled_providers: ['mimo'] }),
      /Provider disabled by config: mimo/,
    )
  })

  it('honors enabled_providers as an allowlist', () => {
    const resolved = resolveProvider('mimo-v2.5-pro', {
      enabled_providers: ['anthropic'],
      provider: {
        anthropic: { options: { apiKey: 'anthropic-key' } },
      },
    })

    assert.strictEqual(resolved.providerKey, 'anthropic')
    assert.strictEqual(resolved.provider.options.apiKey, 'anthropic-key')
  })

  it('streams OpenAI-compatible text chunks without resetting accumulated text', async () => {
    const chunks = [
      {
        id: 'chatcmpl-test',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: 'Hello ' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-test',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: 'world' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-test',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      },
    ]
    const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async () => new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
      },
    }

    const events = []
    for await (const event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Say hello' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
    })) {
      events.push(event)
    }

    assert.strictEqual(events.filter(e => e.type === 'text_start').length, 1)
    assert.strictEqual(events.filter(e => e.type === 'text_delta').map(e => e.data.text).join(''), 'Hello world')
    assert.ok(events.some(e => e.type === 'stop' && e.data.reason === 'end_turn'))
  })
})
