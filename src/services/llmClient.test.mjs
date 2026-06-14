import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createLLMClient } from './llmClient.mjs'
import { PROVIDERS } from './providers.mjs'

const PROVIDER_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'MIMO_API_KEY',
  'DEEPSEEK_API_KEY',
  'GLM_API_KEY',
  'KIMI_API_KEY',
  'MINIMAX_API_KEY',
]

function eventStream(chunks) {
  return chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n'
}

async function withMockProviders(fn) {
  const oldEnv = new Map(PROVIDER_ENV_KEYS.map(key => [key, process.env[key]]))
  const oldMimo = PROVIDERS.mimo.options
  const oldKimi = PROVIDERS.kimi.options
  for (const key of PROVIDER_ENV_KEYS) delete process.env[key]
  try {
    return await fn()
  } finally {
    for (const [key, value] of oldEnv.entries()) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    PROVIDERS.mimo.options = oldMimo
    PROVIDERS.kimi.options = oldKimi
  }
}

describe('createLLMClient provider fallback', () => {
  it('falls back to another configured provider for implicit text generation', async () => {
    await withMockProviders(async () => {
      const calls = []
      PROVIDERS.mimo.options = {
        apiKey: 'mimo-key',
        maxRetries: 0,
        fetch: async () => {
          calls.push('mimo')
          return new Response(JSON.stringify({ error: { message: 'quota exhausted' } }), {
            status: 429,
            headers: { 'content-type': 'application/json' },
          })
        },
      }
      PROVIDERS.kimi.options = {
        apiKey: 'kimi-key',
        maxRetries: 0,
        fetch: async () => {
          calls.push('kimi')
          return new Response(eventStream([
            { id: 'ok', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: null }] },
            { id: 'ok', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
          ]), {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      }

      const llm = createLLMClient()
      const out = await llm.generate('Reply OK', { maxTokens: 8 })

      assert.equal(out.ok, true)
      assert.equal(out.text, 'OK')
      assert.equal(out.providerKey, 'kimi')
      assert.deepEqual(calls, ['mimo', 'kimi'])
    })
  })

  it('falls back to another configured provider for implicit JSON generation', async () => {
    await withMockProviders(async () => {
      const calls = []
      PROVIDERS.mimo.options = {
        apiKey: 'mimo-key',
        maxRetries: 0,
        fetch: async () => {
          calls.push('mimo')
          return new Response(JSON.stringify({ error: { message: 'quota exhausted' } }), {
            status: 429,
            headers: { 'content-type': 'application/json' },
          })
        },
      }
      PROVIDERS.kimi.options = {
        apiKey: 'kimi-key',
        maxRetries: 0,
        fetch: async () => {
          calls.push('kimi')
          return new Response(JSON.stringify({
            id: 'json-ok',
            object: 'chat.completion',
            created: 0,
            model: 'moonshot-v1-128k',
            choices: [{ index: 0, message: { role: 'assistant', content: '{"decision":"fallback ok"}' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        },
      }

      const llm = createLLMClient()
      const out = await llm.generateJson('Return JSON')

      assert.deepEqual(out, { decision: 'fallback ok' })
      assert.deepEqual(calls, ['mimo', 'kimi'])
    })
  })
})
