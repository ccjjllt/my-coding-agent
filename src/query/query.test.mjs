import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { query, textFromFinalMessage } from './query.mjs'

function openAIProviderForChunks(chunks, inspectRequest = () => {}) {
  const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
  return {
    name: 'Mock OpenAI',
    baseUrl: 'https://example.test/v1',
    apiKeyEnv: 'MOCK_OPENAI_KEY',
    protocol: 'openai',
    defaultModel: 'mock-model',
    options: {
      apiKey: 'mock-key',
      fetch: async (_url, init) => {
        inspectRequest(JSON.parse(init.body))
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      },
    },
  }
}

describe('query()', () => {
  it('extracts final-message text when a provider omits text deltas', () => {
    const text = textFromFinalMessage({
      content: [
        { type: 'thinking', thinking: 'hidden' },
        { type: 'text', text: 'Hello' },
        { type: 'text', text: ' world' },
      ],
    })

    assert.equal(text, 'Hello world')
  })

  it('keeps streamed OpenAI-compatible tool arguments attached to their own calls', async () => {
    const provider = openAIProviderForChunks([
      {
        id: 'chatcmpl-query-tools',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: 'call_read', type: 'function', function: { name: 'FileRead', arguments: '{"file_path"' } },
              { index: 1, id: 'call_glob', type: 'function', function: { name: 'Glob', arguments: '{"pattern"' } },
            ],
          },
          finish_reason: null,
        }],
      },
      {
        id: 'chatcmpl-query-tools',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, function: { arguments: ':"README.md"}' } },
              { index: 1, function: { arguments: ':"src/**/*.mjs"}' } },
            ],
          },
          finish_reason: null,
        }],
      },
      {
        id: 'chatcmpl-query-tools',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      },
    ])

    const events = []
    const result = await (async () => {
      const generator = query({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
        systemPrompt: 'test',
        tools: [
          { name: 'FileRead', description: 'read', inputSchema: { type: 'object' } },
          { name: 'Glob', description: 'glob', inputSchema: { type: 'object' } },
        ],
        maxTokens: 16,
      })
      while (true) {
        const next = await generator.next()
        if (next.done) return next.value
        events.push(next.value)
      }
    })()

    assert.deepEqual(events.filter(e => e.type === 'tool_use_start').map(e => [e.data.id, e.data.name]), [
      ['call_read', 'FileRead'],
      ['call_glob', 'Glob'],
    ])
    assert.deepEqual(result.toolUseBlocks, [
      { id: 'call_read', name: 'FileRead', input: { file_path: 'README.md' } },
      { id: 'call_glob', name: 'Glob', input: { pattern: 'src/**/*.mjs' } },
    ])
    assert.deepEqual(result.assistantMessage.content, [
      { type: 'tool_use', id: 'call_read', name: 'FileRead', input: { file_path: 'README.md' } },
      { type: 'tool_use', id: 'call_glob', name: 'Glob', input: { pattern: 'src/**/*.mjs' } },
    ])
  })

  it('returns provider usage without yielding duplicate runtime usage events', async () => {
    const usage = { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 }
    const provider = openAIProviderForChunks([
      {
        id: 'chatcmpl-query-usage',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-query-usage',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      },
      {
        id: 'chatcmpl-query-usage',
        object: 'chat.completion.chunk',
        choices: [],
        usage,
      },
    ])

    const events = []
    const result = await (async () => {
      const generator = query({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Say OK' }] }],
        systemPrompt: 'test',
        tools: [],
        maxTokens: 16,
      })
      while (true) {
        const next = await generator.next()
        if (next.done) return next.value
        events.push(next.value)
      }
    })()

    assert.equal(events.some(e => e.type === 'usage'), false)
    assert.deepEqual(result.usage, usage)
    assert.equal(result.outputTokens, 4)
  })

  it('rejects unsafe streamed tool-use ids before constructing assistant messages', async () => {
    const provider = openAIProviderForChunks([
      {
        id: 'chatcmpl-query-bad-id',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: { tool_calls: [{ index: 0, id: 'bad/id', type: 'function', function: { name: 'FileRead', arguments: '{}' } }] },
          finish_reason: null,
        }],
      },
    ])

    await assert.rejects(async () => {
      const generator = query({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'FileRead', description: 'read', inputSchema: { type: 'object' } }],
        maxTokens: 16,
      })
      while (!(await generator.next()).done) {}
    }, /Provider tool use id contains invalid characters/)
  })

  it('rejects unsafe streamed tool-use names before constructing assistant messages', async () => {
    const provider = openAIProviderForChunks([
      {
        id: 'chatcmpl-query-bad-name',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: { tool_calls: [{ index: 0, id: 'call_bad', type: 'function', function: { name: 'bad/name', arguments: '{}' } }] },
          finish_reason: null,
        }],
      },
    ])

    await assert.rejects(async () => {
      const generator = query({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'FileRead', description: 'read', inputSchema: { type: 'object' } }],
        maxTokens: 16,
      })
      while (!(await generator.next()).done) {}
    }, /Provider tool use name contains invalid characters/)
  })

  it('rejects non-object tool arguments before constructing assistant messages', async () => {
    const provider = openAIProviderForChunks([
      {
        id: 'chatcmpl-query-array-args',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: { tool_calls: [{ index: 0, id: 'call_array', type: 'function', function: { name: 'FileRead', arguments: '[]' } }] },
          finish_reason: null,
        }],
      },
      {
        id: 'chatcmpl-query-array-args',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      },
    ])

    await assert.rejects(async () => {
      const generator = query({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'FileRead', description: 'read', inputSchema: { type: 'object' } }],
        maxTokens: 16,
      })
      while (!(await generator.next()).done) {}
    }, /Tool input must be an object for tool "FileRead" \(call_array\)/)
  })
})
