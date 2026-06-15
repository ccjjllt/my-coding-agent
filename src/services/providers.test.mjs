// ============================================================
// Provider resolution tests
// ============================================================

import { describe, it } from 'node:test'
import assert from 'node:assert'
import { findConfiguredProvider, resolveProvider, streamWithProvider } from './providers.mjs'
import { toolsToAPISchema, streamQuery } from './api-client.mjs'

function managedToolResultFixtures() {
  return {
    persisted: [
      '[Large tool result persisted]',
      'Tool: FileRead',
      'Original chars: 120000',
      'Full content path: .chovy/memory/sessions/s1/tool-results/FileRead-a.txt',
      '',
      'Preview:',
      'bounded preview',
      '',
      '[...full tool result saved to .chovy/memory/sessions/s1/tool-results/FileRead-a.txt]',
    ].join('\n'),
    truncated: 'partial\n\n[Tool result truncated by batch budget: original 90000 chars, limit 200000 chars.]',
  }
}

function anthropicTextSSE(text = 'ok') {
  return [
    'event: message_start',
    `data: ${JSON.stringify({
      type: 'message_start',
      message: {
        id: 'msg_wire',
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
    `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })}`,
    '',
    'event: content_block_stop',
    `data: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
    '',
    'event: message_delta',
    `data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })}`,
    '',
    'event: message_stop',
    `data: ${JSON.stringify({ type: 'message_stop' })}`,
    '',
    '',
  ].join('\n')
}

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

  it('keeps explicit MiMo OpenAI-compatible provider references available', () => {
    const resolved = resolveProvider('mimo/mimo-v2.5-pro')

    assert.strictEqual(resolved.providerKey, 'mimo')
    assert.strictEqual(resolved.provider.protocol, 'openai')
    assert.strictEqual(resolved.model, 'mimo-v2.5-pro')
  })

  it('defaults bare MiMo model names to the validated Anthropic-compatible endpoint', () => {
    const resolved = resolveProvider('mimo-v2.5-pro')

    assert.strictEqual(resolved.providerKey, 'mimo_anthropic')
    assert.strictEqual(resolved.provider.protocol, 'anthropic')
    assert.strictEqual(resolved.model, 'mimo-v2.5-pro')
  })

  it('defaults MiniMax provider selection to MiniMax 2.7', () => {
    const byProvider = resolveProvider('minimax')
    const byModel = resolveProvider('MiniMax-M2.7')

    assert.strictEqual(byProvider.providerKey, 'minimax')
    assert.strictEqual(byProvider.provider.protocol, 'openai')
    assert.strictEqual(byProvider.model, 'MiniMax-M2.7')
    assert.strictEqual(byModel.providerKey, 'minimax')
    assert.strictEqual(byModel.model, 'MiniMax-M2.7')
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

  it('rejects unsafe tool names in legacy Anthropic API schema conversion', () => {
    assert.throws(
      () => toolsToAPISchema([{ name: 'bad/name', description: 'Bad', inputSchema: { type: 'object' } }]),
      /Tool name contains invalid characters/
    )
  })

  it('rejects unsafe legacy Anthropic tool-use history before API calls', async () => {
    let called = false
    const client = { messages: { stream: () => { called = true; throw new Error('should not call API') } } }

    await assert.rejects(async () => {
      for await (const _event of streamQuery({
        client,
        messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'bad', name: 'bad/name', input: {} }] }],
        systemPrompt: 'test',
        tools: [],
      })) {}
    }, /Tool use history name contains invalid characters/)
    assert.strictEqual(called, false)
  })

  it('rejects unsafe legacy Anthropic tool-use ids before API calls', async () => {
    let called = false
    const client = { messages: { stream: () => { called = true; throw new Error('should not call API') } } }

    await assert.rejects(async () => {
      for await (const _event of streamQuery({
        client,
        messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'bad/id', name: 'FileRead', input: {} }] }],
        systemPrompt: 'test',
        tools: [],
      })) {}
    }, /Tool use history id contains invalid characters/)
    assert.strictEqual(called, false)
  })

  it('rejects unsafe legacy Anthropic tool-result ids before API calls', async () => {
    let called = false
    const client = { messages: { stream: () => { called = true; throw new Error('should not call API') } } }

    await assert.rejects(async () => {
      for await (const _event of streamQuery({
        client,
        messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'bad/id', content: 'x' }] }],
        systemPrompt: 'test',
        tools: [],
      })) {}
    }, /Tool result history id contains invalid characters/)
    assert.strictEqual(called, false)
  })

  it('rejects unsafe OpenAI-compatible tool schema names before provider requests', async () => {
    let called = false
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async () => { called = true; throw new Error('should not call provider') },
      },
    }

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'bad/name', description: 'Bad', inputSchema: { type: 'object' } }],
      })) {}
    }, /Tool name contains invalid characters/)
    assert.strictEqual(called, false)
  })

  it('rejects unsafe provider tool-use history before replaying requests', async () => {
    let called = false
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async () => { called = true; throw new Error('should not call provider') },
      },
    }

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'bad', name: 'bad/name', input: {} }] }],
        systemPrompt: 'test',
        tools: [],
      })) {}
    }, /Tool use history name contains invalid characters/)
    assert.strictEqual(called, false)
  })

  it('rejects unsafe provider tool-use ids before replaying requests', async () => {
    let called = false
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async () => { called = true; throw new Error('should not call provider') },
      },
    }

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'bad/id', name: 'FileRead', input: {} }] }],
        systemPrompt: 'test',
        tools: [],
      })) {}
    }, /Tool use history id contains invalid characters/)
    assert.strictEqual(called, false)
  })

  it('rejects unsafe provider tool-result ids before replaying requests', async () => {
    let called = false
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async () => { called = true; throw new Error('should not call provider') },
      },
    }

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'bad/id', content: 'x' }] }],
        systemPrompt: 'test',
        tools: [],
      })) {}
    }, /Tool result history id contains invalid characters/)
    assert.strictEqual(called, false)
  })

  it('rejects unsafe Anthropic-compatible tool schema names before provider requests', async () => {
    const provider = {
      name: 'Mock Anthropic',
      baseUrl: 'https://example.test',
      apiKeyEnv: 'MOCK_ANTHROPIC_KEY',
      protocol: 'anthropic',
      defaultModel: 'mock-model',
      options: { apiKey: 'mock-key' },
    }

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'bad/name', description: 'Bad', inputSchema: { type: 'object' } }],
      })) {}
    }, /Tool name contains invalid characters/)
  })

  it('passes managed tool_result content through Anthropic-compatible provider requests', async () => {
    const { persisted, truncated } = managedToolResultFixtures()
    let requestBody = null
    const provider = {
      name: 'Mock Anthropic',
      baseUrl: 'https://example.test',
      apiKeyEnv: 'MOCK_ANTHROPIC_KEY',
      protocol: 'anthropic',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async (_url, init) => {
          requestBody = JSON.parse(init.body)
          return new Response(anthropicTextSSE('ok'), {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      },
    }

    for await (const _event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call_persisted', name: 'FileRead', input: { file_path: 'huge.txt' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_persisted', content: persisted }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call_truncated', name: 'Grep', input: { pattern: 'x' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_truncated', content: truncated }] },
      ],
      systemPrompt: 'test',
      tools: [
        { name: 'FileRead', description: 'read', inputSchema: { type: 'object' } },
        { name: 'Grep', description: 'grep', inputSchema: { type: 'object' } },
      ],
      maxTokens: 16,
    })) {}

    assert.deepStrictEqual(requestBody.system, [{ type: 'text', text: 'test' }])
    const toolResults = requestBody.messages
      .flatMap(m => m.content || [])
      .filter(block => block.type === 'tool_result')
    assert.deepStrictEqual(toolResults.map(block => block.tool_use_id), ['call_persisted', 'call_truncated'])
    assert.strictEqual(toolResults[0].content, persisted)
    assert.strictEqual(toolResults[1].content, truncated)
    assert.match(toolResults[0].content, /Full content path: \.chovy\/memory\/sessions\/s1\/tool-results\/FileRead-a\.txt/)
    assert.match(toolResults[1].content, /Tool result truncated by batch budget/)
  })

  it('auto-selects the validated MiMo Anthropic-compatible endpoint when MIMO_API_KEY is set', () => {
    const previous = process.env.MIMO_API_KEY
    process.env.MIMO_API_KEY = 'env-key'
    try {
      const resolved = findConfiguredProvider()

      assert.ok(resolved)
      assert.strictEqual(resolved.providerKey, 'mimo_anthropic')
      assert.strictEqual(resolved.provider.protocol, 'anthropic')
    } finally {
      if (previous === undefined) delete process.env.MIMO_API_KEY
      else process.env.MIMO_API_KEY = previous
    }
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

  it('requests and emits OpenAI-compatible streaming usage', async () => {
    let requestBody = null
    const chunks = [
      {
        id: 'chatcmpl-usage',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-usage',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      },
      {
        id: 'chatcmpl-usage',
        object: 'chat.completion.chunk',
        choices: [],
        usage: {
          prompt_tokens: 12,
          completion_tokens: 3,
          total_tokens: 15,
          prompt_tokens_details: { cached_tokens: 4 },
        },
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
        fetch: async (_url, init) => {
          requestBody = JSON.parse(init.body)
          return new Response(body, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      },
    }

    const events = []
    for await (const event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Say OK' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
    })) {
      events.push(event)
    }

    assert.deepStrictEqual(requestBody.stream_options, { include_usage: true })
    assert.deepStrictEqual(events.find(e => e.type === 'usage')?.data, chunks[2].usage)
  })

  it('can disable OpenAI-compatible streaming usage for providers that reject stream_options', async () => {
    let requestBody = null
    const body = 'data: ' + JSON.stringify({
      id: 'chatcmpl-no-usage',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: null }],
    }) + '\n\n' + 'data: ' + JSON.stringify({
      id: 'chatcmpl-no-usage',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    }) + '\n\n' + 'data: [DONE]\n\n'
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        includeUsage: false,
        fetch: async (_url, init) => {
          requestBody = JSON.parse(init.body)
          return new Response(body, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      },
    }

    for await (const _event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Say OK' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
    })) {}

    assert.equal(requestBody.stream_options, undefined)
  })

  it('filters provider-emitted think tags from OpenAI-compatible visible text', async () => {
    const chunks = [
      {
        id: 'chatcmpl-think-tags',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: '<thi' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-think-tags',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: 'nk>internal reasoning' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-think-tags',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: '</thi' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-think-tags',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: 'nk>\n\nOK' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-think-tags',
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
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Say OK' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
    })) {
      events.push(event)
    }

    // 可见正文不含 think 内容（think 标签被剥离出可见通道）
    assert.strictEqual(events.filter(e => e.type === 'text_delta').map(e => e.data.text).join(''), 'OK')
    // D5：think 内容现在作为 thinking 块保留（不再静默丢弃），并发出 thinking_* 事件
    assert.strictEqual(events.filter(e => e.type === 'thinking_delta').map(e => e.data.text).join(''), 'internal reasoning')
    assert.ok(events.some(e => e.type === 'thinking_start'), 'emits thinking_start')
    assert.ok(events.some(e => e.type === 'thinking_stop'), 'emits thinking_stop')
    assert.deepStrictEqual(events.find(e => e.type === 'message_complete').data.content, [
      { type: 'thinking', thinking: 'internal reasoning' },
      { type: 'text', text: 'OK' },
    ])
  })

  it('D5: streams OpenAI reasoning_content as thinking_delta', async () => {
    // DeepSeek/GLM/Kimi/MiniMax 把推理过程放在 delta.reasoning_content（或 reasoning）字段。
    const chunks = [
      {
        id: 'chatcmpl-reasoning',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { reasoning_content: 'Let me think...' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-reasoning',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { reasoning_content: ' about it.' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-reasoning',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { content: 'Answer is 42' }, finish_reason: null }],
      },
      {
        id: 'chatcmpl-reasoning',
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
      messages: [{ role: 'user', content: [{ type: 'text', text: 'What is the answer?' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
    })) {
      events.push(event)
    }

    // reasoning_content → thinking_delta（拼接完整）
    assert.strictEqual(events.filter(e => e.type === 'thinking_delta').map(e => e.data.text).join(''), 'Let me think... about it.')
    assert.ok(events.some(e => e.type === 'thinking_start'), 'emits thinking_start')
    assert.ok(events.some(e => e.type === 'thinking_stop'), 'emits thinking_stop')
    // 正文不受影响
    assert.strictEqual(events.filter(e => e.type === 'text_delta').map(e => e.data.text).join(''), 'Answer is 42')
    // message_complete 同时包含 thinking 与 text 块
    assert.deepStrictEqual(events.find(e => e.type === 'message_complete').data.content, [
      { type: 'thinking', thinking: 'Let me think... about it.' },
      { type: 'text', text: 'Answer is 42' },
    ])
  })

  it('D5: streams Anthropic thinking blocks as thinking_delta', async () => {
    // Claude 扩展思考（extended thinking）：content_block_start type=thinking，
    // thinking_delta 增量，signature_delta 签名，content_block_stop 闭合。
    const body = [
      'event: message_start',
      `data: ${JSON.stringify({
        type: 'message_start',
        message: {
          id: 'msg_thinking', type: 'message', role: 'assistant', model: 'mock-model',
          content: [], stop_reason: null, stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      })}`,
      '',
      // thinking 块
      'event: content_block_start',
      `data: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } })}`,
      '',
      'event: content_block_delta',
      `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Reasoning ' } })}`,
      '',
      'event: content_block_delta',
      `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'step by step' } })}`,
      '',
      'event: content_block_delta',
      `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc' } })}`,
      '',
      'event: content_block_stop',
      `data: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
      '',
      // text 块
      'event: content_block_start',
      `data: ${JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } })}`,
      '',
      'event: content_block_delta',
      `data: ${JSON.stringify({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Final answer' } })}`,
      '',
      'event: content_block_stop',
      `data: ${JSON.stringify({ type: 'content_block_stop', index: 1 })}`,
      '',
      'event: message_delta',
      `data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } })}`,
      '',
      'event: message_stop',
      `data: ${JSON.stringify({ type: 'message_stop' })}`,
      '',
      '',
    ].join('\n')
    const provider = {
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

    const events = []
    for await (const event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Solve it' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
    })) {
      events.push(event)
    }

    // thinking 块 → thinking_delta（拼接完整）
    assert.strictEqual(events.filter(e => e.type === 'thinking_delta').map(e => e.data.text).join(''), 'Reasoning step by step')
    assert.ok(events.some(e => e.type === 'thinking_start'), 'emits thinking_start for thinking block')
    assert.ok(events.some(e => e.type === 'thinking_stop'), 'emits thinking_stop when thinking block closes')
    // text 块不受影响
    assert.strictEqual(events.filter(e => e.type === 'text_delta').map(e => e.data.text).join(''), 'Final answer')
    // thinking_stop 出现在 thinking 块的 content_block_stop，不应出现在 text 块的 stop
    const stopIdx = events.findIndex(e => e.type === 'thinking_stop')
    assert.ok(stopIdx >= 0, 'thinking_stop emitted')
  })

  it('streams multiple OpenAI-compatible tool calls independently', async () => {
    const chunks = [
      {
        id: 'chatcmpl-tools',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: 'call_a', type: 'function', function: { name: 'FileRead', arguments: '{"file_path"' } },
              { index: 1, id: 'call_b', type: 'function', function: { name: 'Glob', arguments: '{"pattern"' } },
            ],
          },
          finish_reason: null,
        }],
      },
      {
        id: 'chatcmpl-tools',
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
        id: 'chatcmpl-tools',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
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
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
      systemPrompt: 'test',
      tools: [
        { name: 'FileRead', description: 'read', inputSchema: { type: 'object' } },
        { name: 'Glob', description: 'glob', inputSchema: { type: 'object' } },
      ],
      maxTokens: 16,
    })) {
      events.push(event)
    }

    const starts = events.filter(e => e.type === 'tool_use_start')
    assert.deepStrictEqual(starts.map(e => [e.data.id, e.data.name]), [['call_a', 'FileRead'], ['call_b', 'Glob']])

    const complete = events.find(e => e.type === 'message_complete')
    assert.ok(complete)
    assert.deepStrictEqual(complete.data.content.filter(b => b.type === 'tool_use'), [
      { type: 'tool_use', id: 'call_a', name: 'FileRead', input: { file_path: 'README.md' } },
      { type: 'tool_use', id: 'call_b', name: 'Glob', input: { pattern: 'src/**/*.mjs' } },
    ])
    assert.ok(events.some(e => e.type === 'stop' && e.data.reason === 'tool_use'))
  })

  it('rejects malformed OpenAI-compatible tool arguments instead of calling tools with empty args', async () => {
    const chunks = [
      {
        id: 'chatcmpl-bad-json',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: 'call_bad', type: 'function', function: { name: 'FileRead', arguments: '{"file_path":' } },
            ],
          },
          finish_reason: null,
        }],
      },
      {
        id: 'chatcmpl-bad-json',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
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

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'FileRead', description: 'read', inputSchema: { type: 'object' } }],
        maxTokens: 16,
      })) {}
    }, /Invalid JSON arguments for OpenAI-compatible tool "FileRead" \(call_bad\)/)
  })

  it('rejects unsafe OpenAI-compatible streamed tool ids before recording tool calls', async () => {
    const chunks = [
      {
        id: 'chatcmpl-bad-id',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: 'bad/id', type: 'function', function: { name: 'FileRead', arguments: '{}' } },
            ],
          },
          finish_reason: null,
        }],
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

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'FileRead', description: 'read', inputSchema: { type: 'object' } }],
        maxTokens: 16,
      })) {}
    }, /Provider tool use id contains invalid characters/)
  })

  it('rejects unsafe OpenAI-compatible streamed tool names before recording tool calls', async () => {
    const chunks = [
      {
        id: 'chatcmpl-bad-name',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: 'call_bad', type: 'function', function: { name: 'bad/name', arguments: '{}' } },
            ],
          },
          finish_reason: null,
        }],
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

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect files' }] }],
        systemPrompt: 'test',
        tools: [{ name: 'FileRead', description: 'read', inputSchema: { type: 'object' } }],
        maxTokens: 16,
      })) {}
    }, /Provider tool use name contains invalid characters/)
  })

  it('sends prior tool uses to OpenAI-compatible providers as tool_calls', async () => {
    let requestBody = null
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async (_url, init) => {
          requestBody = JSON.parse(init.body)
          return new Response('data: ' + JSON.stringify({
            id: 'chatcmpl-history',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }],
          }) + '\n\n' + 'data: ' + JSON.stringify({
            id: 'chatcmpl-history',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }) + '\n\n' + 'data: [DONE]\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      },
    }

    for await (const _event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Read README' }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call_read', name: 'FileRead', input: { file_path: 'README.md' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_read', content: 'README content' }] },
      ],
      systemPrompt: 'test',
      tools: [{ name: 'FileRead', description: 'read', inputSchema: { type: 'object' } }],
      maxTokens: 16,
    })) {}

    const assistant = requestBody.messages.find(m => m.role === 'assistant')
    assert.deepStrictEqual(assistant.tool_calls, [{
      id: 'call_read',
      type: 'function',
      function: { name: 'FileRead', arguments: JSON.stringify({ file_path: 'README.md' }) },
    }])
    assert.strictEqual(requestBody.messages.find(m => m.role === 'tool').tool_call_id, 'call_read')
  })

  it('passes managed tool_result content through OpenAI-compatible provider requests', async () => {
    const { persisted, truncated } = managedToolResultFixtures()
    let requestBody = null
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async (_url, init) => {
          requestBody = JSON.parse(init.body)
          return new Response('data: ' + JSON.stringify({
            id: 'chatcmpl-managed',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }],
          }) + '\n\n' + 'data: ' + JSON.stringify({
            id: 'chatcmpl-managed',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }) + '\n\n' + 'data: [DONE]\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      },
    }

    for await (const _event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call_persisted', name: 'FileRead', input: { file_path: 'huge.txt' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_persisted', content: persisted }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call_truncated', name: 'Grep', input: { pattern: 'x' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_truncated', content: truncated }] },
      ],
      systemPrompt: 'test',
      tools: [
        { name: 'FileRead', description: 'read', inputSchema: { type: 'object' } },
        { name: 'Grep', description: 'grep', inputSchema: { type: 'object' } },
      ],
      maxTokens: 16,
    })) {}

    const toolMessages = requestBody.messages.filter(m => m.role === 'tool')
    assert.deepStrictEqual(toolMessages.map(m => m.tool_call_id), ['call_persisted', 'call_truncated'])
    assert.strictEqual(toolMessages[0].content, persisted)
    assert.strictEqual(toolMessages[1].content, truncated)
    assert.match(toolMessages[0].content, /Full content path: \.chovy\/memory\/sessions\/s1\/tool-results\/FileRead-a\.txt/)
    assert.match(toolMessages[1].content, /Tool result truncated by batch budget/)
  })

  it('retries OpenAI-compatible stream creation on transient server errors before any output', async () => {
    let calls = 0
    const retries = []
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        maxRetries: 1,
        retrySleepFn: async () => {},
        onRetry: info => retries.push(info),
        fetch: async () => {
          calls += 1
          if (calls === 1) {
            return new Response(JSON.stringify({ error: { message: 'temporary outage' } }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response('data: ' + JSON.stringify({
            id: 'chatcmpl-retry',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: null }],
          }) + '\n\n' + 'data: ' + JSON.stringify({
            id: 'chatcmpl-retry',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }) + '\n\n' + 'data: [DONE]\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      },
    }

    let text = ''
    for await (const event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
    })) {
      if (event.type === 'text_delta') text += event.data.text
    }

    assert.strictEqual(calls, 2)
    assert.strictEqual(retries.length, 1)
    assert.strictEqual(text, 'OK')
  })

  it('does not retry authentication failures', async () => {
    let calls = 0
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        maxRetries: 3,
        retrySleepFn: async () => {},
        fetch: async () => {
          calls += 1
          return new Response(JSON.stringify({ error: { message: 'bad key' } }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          })
        },
      },
    }

    await assert.rejects(async () => {
      for await (const _event of streamWithProvider({
        providerKey: 'mock',
        provider,
        model: 'mock-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK' }] }],
        systemPrompt: 'test',
        tools: [],
        maxTokens: 16,
      })) {}
    }, /401|bad key|Unauthorized/i)

    assert.strictEqual(calls, 1)
  })

  it('passes abort signals to OpenAI-compatible provider requests', async () => {
    let requestSignal = null
    const controller = new AbortController()
    const provider = {
      name: 'Mock OpenAI',
      baseUrl: 'https://example.test/v1',
      apiKeyEnv: 'MOCK_OPENAI_KEY',
      protocol: 'openai',
      defaultModel: 'mock-model',
      options: {
        apiKey: 'mock-key',
        fetch: async (_url, init) => {
          requestSignal = init.signal
          return new Response('data: ' + JSON.stringify({
            id: 'chatcmpl-signal',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: null }],
          }) + '\n\n' + 'data: ' + JSON.stringify({
            id: 'chatcmpl-signal',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }) + '\n\n' + 'data: [DONE]\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        },
      },
    }

    for await (const _event of streamWithProvider({
      providerKey: 'mock',
      provider,
      model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK' }] }],
      systemPrompt: 'test',
      tools: [],
      maxTokens: 16,
      signal: controller.signal,
    })) {}

    assert.ok(requestSignal)
    controller.abort(new Error('cancelled'))
    assert.strictEqual(requestSignal.aborted, true)
  })
})
