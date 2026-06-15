// ============================================================
// P2.1 协议翻译层单元测试 — 双向 Anthropic ⇄ OpenAI Chat 转换
// 零网络依赖，纯数据结构验证
// ============================================================

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  anthropicToOpenAIMessages,
  anthropicToOpenAITools,
  openAIToAnthropicMessage,
  openAIToAnthropicStopReason,
  normalizeAnthropicSystem,
} from '../transforms.mjs'

describe('P2.1 transforms: Anthropic → OpenAI messages', () => {
  test('system prompt 转成 system role 消息', () => {
    const msgs = anthropicToOpenAIMessages('You are helpful.', [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    ])
    assert.equal(msgs[0].role, 'system')
    assert.equal(msgs[0].content, 'You are helpful.')
    assert.equal(msgs[1].role, 'user')
    assert.equal(msgs[1].content, 'hi')
  })

  test('assistant tool_use 转成 tool_calls', () => {
    const msgs = anthropicToOpenAIMessages(null, [
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Let me check.' },
          { type: 'tool_use', id: 'tu_1', name: 'FileRead', input: { file_path: '/a' } },
        ],
      },
    ])
    assert.equal(msgs[0].role, 'assistant')
    assert.equal(msgs[0].content, 'Let me check.')
    assert.ok(msgs[0].tool_calls)
    assert.equal(msgs[0].tool_calls[0].id, 'tu_1')
    assert.equal(msgs[0].tool_calls[0].type, 'function')
    assert.equal(msgs[0].tool_calls[0].function.name, 'FileRead')
    assert.deepEqual(JSON.parse(msgs[0].tool_calls[0].function.arguments), { file_path: '/a' })
  })

  test('user tool_result 转成独立 tool role 消息', () => {
    const msgs = anthropicToOpenAIMessages(null, [
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu_1', content: 'file contents here' },
          { type: 'text', text: 'what next?' },
        ],
      },
    ])
    assert.equal(msgs[0].role, 'tool')
    assert.equal(msgs[0].tool_call_id, 'tu_1')
    assert.equal(msgs[0].content, 'file contents here')
    assert.equal(msgs[1].role, 'user')
    assert.equal(msgs[1].content, 'what next?')
  })

  test('空 system 不产生 system 消息', () => {
    const msgs = anthropicToOpenAIMessages('', [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    ])
    assert.equal(msgs.length, 1)
    assert.equal(msgs[0].role, 'user')
  })

  test('managed tool_result markers remain intact in OpenAI tool messages', () => {
    const persisted = [
      '[Large tool result persisted]',
      'Tool: FileRead',
      'Original chars: 120000',
      'Full content path: .chovy/memory/sessions/s1/tool-results/FileRead-a.txt',
      '',
      'Preview:',
      'bounded preview',
      '',
      '[...full tool result saved to .chovy/memory/sessions/s1/tool-results/FileRead-a.txt]',
    ].join('\n')
    const truncated = 'partial\n\n[Tool result truncated by batch budget: original 90000 chars, limit 200000 chars.]'

    const msgs = anthropicToOpenAIMessages(null, [{
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'tu_persisted', content: persisted },
        { type: 'tool_result', tool_use_id: 'tu_truncated', content: truncated },
      ],
    }])

    assert.deepEqual(msgs.map(m => [m.role, m.tool_call_id]), [
      ['tool', 'tu_persisted'],
      ['tool', 'tu_truncated'],
    ])
    assert.equal(msgs[0].content, persisted)
    assert.equal(msgs[1].content, truncated)
    assert.match(msgs[0].content, /Full content path: \.chovy\/memory\/sessions\/s1\/tool-results\/FileRead-a\.txt/)
    assert.match(msgs[1].content, /Tool result truncated by batch budget/)
  })
})

describe('P2.1 transforms: Anthropic → OpenAI tools', () => {
  test('工具定义正确转换（input_schema → parameters）', () => {
    const tools = anthropicToOpenAITools([
      {
        name: 'Bash',
        description: 'Run a command',
        input_schema: { type: 'object', properties: { command: { type: 'string' } } },
      },
    ])
    assert.equal(tools[0].type, 'function')
    assert.equal(tools[0].function.name, 'Bash')
    assert.equal(tools[0].function.description, 'Run a command')
    assert.deepEqual(tools[0].function.parameters, { type: 'object', properties: { command: { type: 'string' } } })
  })

  test('兼容 inputSchema 字段名（camelCase）', () => {
    const tools = anthropicToOpenAITools([
      { name: 'Read', description: 'd', inputSchema: { type: 'object' } },
    ])
    assert.deepEqual(tools[0].function.parameters, { type: 'object' })
  })

  test('空工具列表返回空数组', () => {
    assert.deepEqual(anthropicToOpenAITools([]), [])
    assert.deepEqual(anthropicToOpenAITools(null), [])
  })

  test('拒绝非法工具名（注入防护）', () => {
    assert.throws(
      () => anthropicToOpenAITools([{ name: 'bad/name', description: 'x' }]),
      /invalid characters/i,
    )
  })
})

describe('P2.1 transforms: OpenAI → Anthropic', () => {
  test('纯文本 assistant 消息转换', () => {
    const result = openAIToAnthropicMessage({
      role: 'assistant',
      content: 'Hello!',
      finish_reason: 'stop',
    }, { prompt_tokens: 10, completion_tokens: 5 })
    assert.equal(result.content.length, 1)
    assert.equal(result.content[0].type, 'text')
    assert.equal(result.content[0].text, 'Hello!')
    assert.equal(result.stop_reason, 'end_turn')
    assert.equal(result.usage.input_tokens, 10)
    assert.equal(result.usage.output_tokens, 5)
  })

  test('tool_calls 转成 tool_use 块', () => {
    const result = openAIToAnthropicMessage({
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{
        id: 'call_1',
        function: { name: 'Bash', arguments: '{"command":"ls"}' },
      }],
    })
    assert.equal(result.content.length, 1)
    assert.equal(result.content[0].type, 'tool_use')
    assert.equal(result.content[0].id, 'call_1')
    assert.equal(result.content[0].name, 'Bash')
    assert.deepEqual(result.content[0].input, { command: 'ls' })
    assert.equal(result.stop_reason, 'tool_use')
  })

  test('stop_reason 映射', () => {
    assert.equal(openAIToAnthropicStopReason('tool_calls'), 'tool_use')
    assert.equal(openAIToAnthropicStopReason('length'), 'max_tokens')
    assert.equal(openAIToAnthropicStopReason('stop'), 'end_turn')
    assert.equal(openAIToAnthropicStopReason(null), 'end_turn')
    assert.equal(openAIToAnthropicStopReason('unknown'), 'end_turn')
  })

  test('拒绝非法 tool_call id（注入防护）', () => {
    assert.throws(
      () => openAIToAnthropicMessage({
        role: 'assistant', content: '', tool_calls: [{ id: 'bad/id', function: { name: 'x', arguments: '{}' } }],
      }),
      /invalid characters/i,
    )
  })
})

describe('P2.1 transforms: normalizeAnthropicSystem', () => {
  test('string 转成数组形态', () => {
    assert.deepEqual(normalizeAnthropicSystem('hello'), [{ type: 'text', text: 'hello' }])
  })

  test('数组保持原样', () => {
    const arr = [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]
    assert.equal(normalizeAnthropicSystem(arr), arr)
  })

  test('空值返回 undefined', () => {
    assert.equal(normalizeAnthropicSystem(''), undefined)
    assert.equal(normalizeAnthropicSystem(null), undefined)
  })
})
