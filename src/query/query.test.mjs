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

function anthropicProviderForSSE(body) {
  return {
    name: 'Mock Anthropic',
    baseUrl: 'https://example.test',
    apiKeyEnv: 'MOCK_ANTHROPIC_KEY',
    protocol: 'anthropic',
    defaultModel: 'mock-model',
    options: {
      apiKey: 'mock-key',
      fetch: async () => new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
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

  it('keeps all streamed text blocks in the assistant history message', async () => {
    const body = [
      'event: message_start',
      `data: ${JSON.stringify({
        type: 'message_start',
        message: {
          id: 'msg_multi_text',
          type: 'message',
          role: 'assistant',
          model: 'mock-model',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      })}`,
      '',
      'event: content_block_start',
      `data: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })}`,
      '',
      'event: content_block_delta',
      `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'First block. ' } })}`,
      '',
      'event: content_block_stop',
      `data: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
      '',
      'event: content_block_start',
      `data: ${JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } })}`,
      '',
      'event: content_block_delta',
      `data: ${JSON.stringify({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Second block.' } })}`,
      '',
      'event: content_block_stop',
      `data: ${JSON.stringify({ type: 'content_block_stop', index: 1 })}`,
      '',
      'event: message_delta',
      `data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } })}`,
      '',
      'event: message_stop',
      `data: ${JSON.stringify({ type: 'message_stop' })}`,
      '',
      '',
    ].join('\n')

    const events = []
    const result = await (async () => {
      const generator = query({
        providerKey: 'mock',
        provider: anthropicProviderForSSE(body),
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Say two parts' }] }],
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

    assert.equal(events.filter(e => e.type === 'text_delta').map(e => e.data.text).join(''), 'First block. Second block.')
    assert.deepEqual(result.assistantMessage.content, [
      { type: 'text', text: 'First block. Second block.' },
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
