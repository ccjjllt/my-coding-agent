import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { AgentLoop } from './agent-loop.mjs'
import { createAssistantMessage, createToolResultMessage, createUserMessage } from '../types/messages.mjs'

function openAIProviderForChunks(chunks) {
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

describe('AgentLoop', () => {
  it('uses the shared query parser for multiple OpenAI-compatible tool calls', async () => {
    const provider = openAIProviderForChunks([
      {
        id: 'chatcmpl-agent-loop',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: 'call_a', type: 'function', function: { name: 'ReadA', arguments: '{"value"' } },
              { index: 1, id: 'call_b', type: 'function', function: { name: 'ReadB', arguments: '{"value"' } },
            ],
          },
          finish_reason: null,
        }],
      },
      {
        id: 'chatcmpl-agent-loop',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, function: { arguments: ':"alpha"}' } },
              { index: 1, function: { arguments: ':"beta"}' } },
            ],
          },
          finish_reason: null,
        }],
      },
      {
        id: 'chatcmpl-agent-loop',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      },
    ])
    const toolResults = []
    const tools = ['ReadA', 'ReadB'].map(name => ({
      name,
      description: name,
      inputSchema: { type: 'object' },
      isReadOnly: () => true,
      call: async (input) => {
        toolResults.push({ name, input })
        return { output: `${name}:${input.value}` }
      },
    }))
    const loop = new AgentLoop({
      tools,
      model: 'mock-model',
      providerKey: 'mock',
      provider,
      cwd: process.cwd(),
      permissionMode: 'bypassPermissions',
      maxTurns: 1,
    })

    const events = []
    for await (const event of loop.run('inspect both')) {
      events.push(event)
    }

    assert.deepEqual(events.filter(e => e.type === 'tool_use_start').map(e => [e.data.id, e.data.name]), [
      ['call_a', 'ReadA'],
      ['call_b', 'ReadB'],
    ])
    assert.deepEqual(toolResults, [
      { name: 'ReadA', input: { value: 'alpha' } },
      { name: 'ReadB', input: { value: 'beta' } },
    ])
    assert.equal(events.filter(e => e.type === 'tool_result').length, 2)
  })

  it('deletes the full selected turn from the compatibility context manager', () => {
    const loop = new AgentLoop({
      tools: [],
      model: 'mock-model',
      providerKey: 'mock',
      provider: openAIProviderForChunks([]),
      cwd: process.cwd(),
      permissionMode: 'bypassPermissions',
    })
    loop.contextManager.addMessages([
      createUserMessage('inspect file'),
      createAssistantMessage([{ type: 'tool_use', id: 'toolu_loop', name: 'Read', input: {} }]),
      createToolResultMessage('toolu_loop', 'file data'),
      createAssistantMessage([{ type: 'text', text: 'done' }]),
      createUserMessage('next task'),
      createAssistantMessage([{ type: 'text', text: 'next answer' }]),
    ])

    assert.equal(loop.deleteTurn(1), true)

    assert.deepEqual(loop.contextManager.messages.map(m => [m.role, m.content[0].type]), [
      ['user', 'text'],
      ['assistant', 'text'],
    ])
    assert.equal(loop.contextManager.messages[0].content[0].text, 'next task')
    assert.equal(loop.contextManager.messages.some(m => m.content?.[0]?.type === 'tool_result'), false)
  })
})
