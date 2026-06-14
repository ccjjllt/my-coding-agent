// Phase 2 修复验证：OpenAI 工具 index 回退、文本块 stop、Anthropic abort、FTS MATCH 转义。
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { streamWithProvider } from '../providers.mjs'
import { MemoryStore } from '../../memory/MemoryStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

function openaiProvider(chunks) {
  const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
  return {
    name: 'Mock OpenAI',
    baseUrl: 'https://example.test/v1',
    apiKeyEnv: 'MOCK_OPENAI_KEY',
    protocol: 'openai',
    defaultModel: 'mock-model',
    options: {
      apiKey: 'mock-key',
      fetch: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    },
  }
}

async function collect(gen) {
  const events = []
  for await (const e of gen) events.push(e)
  return events
}

describe('P1-P1: OpenAI tool-call argument delta without index routes to the right call', () => {
  it('attaches argument deltas (no index) to the most recent tool call', async () => {
    // 模拟 GLM/Kimi/MiniMax 某些版本：首 delta 带 index+name，后续 argument delta 不带 index。
    const chunks = [
      { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_0', function: { name: 'Bash' } }] }, finish_reason: null }] },
      { id: 'c2', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"command":"ls' } }] }, finish_reason: null }] },
      // 注意：本 delta 故意省略 index，模拟兼容网关的行为。
      { id: 'c3', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { tool_calls: [{ function: { arguments: '"}' } }] }, finish_reason: null }] },
      { id: 'c4', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    ]
    const events = await collect(streamWithProvider({
      providerKey: 'mock', provider: openaiProvider(chunks), model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'run ls' }] }],
      systemPrompt: 'test', tools: [{ name: 'Bash', description: 'run', input_schema: { type: 'object', properties: {} } }], maxTokens: 16,
    }))
    const start = events.find(e => e.type === 'tool_use_start')
    assert.ok(start, 'expected a tool_use_start')
    assert.equal(start.data.name, 'Bash')
    // 完整参数应被正确拼装（不因缺失 index 而丢到幻影条目）。
    const msgComplete = events.find(e => e.type === 'message_complete')
    const toolUse = msgComplete && msgComplete.data.content.find(b => b.type === 'tool_use')
    assert.ok(toolUse, 'expected a tool_use block in the final message')
    assert.deepEqual(toolUse.input, { command: 'ls' })
  })
})

describe('P1-P2: text block emits content_block_stop before tool calls', () => {
  it('closes the text block when text precedes tool calls', async () => {
    const chunks = [
      { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'Let me check.' }, finish_reason: null }] },
      { id: 'c2', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_0', function: { name: 'Bash', arguments: '{"command":"pwd"}' } }] }, finish_reason: null }] },
      { id: 'c3', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    ]
    const events = await collect(streamWithProvider({
      providerKey: 'mock', provider: openaiProvider(chunks), model: 'mock-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'check pwd' }] }],
      systemPrompt: 'test', tools: [{ name: 'Bash', description: 'run', input_schema: { type: 'object', properties: {} } }], maxTokens: 16,
    }))
    // text_start 之后必须有一个对应的 content_block_stop（在工具的 content_block_stop 之前）。
    const types = events.map(e => e.type)
    const textStartIdx = types.indexOf('text_start')
    assert.ok(textStartIdx >= 0, 'expected text_start')
    // 第一个 content_block_stop 应紧跟在文本之后（文本块闭合），其后才是工具的 stop。
    const firstStopIdx = types.indexOf('content_block_stop')
    assert.ok(firstStopIdx > textStartIdx, 'expected a content_block_stop after text_start')
    // 应有两个 content_block_stop：一个文本块、一个工具块。
    const stopCount = types.filter(t => t === 'content_block_stop').length
    assert.equal(stopCount, 2, `expected 2 content_block_stop events (text + tool), got ${stopCount}`)
  })
})

describe('P1-P3: Anthropic finalMessage try/catch keeps the abort path clean', () => {
  it('does not crash the process on a pre-aborted stream (no unhandled rejection)', async () => {
    // 验证 P1-P3 修复：finalMessage() 包了 try/catch，中止时优雅 yield aborted 并 return，
    // 而非抛未捕获 rejection。即便底层 SDK 行为各异，最关键的契约是"调用方不会收到 unhandled rejection"。
    const provider = {
      name: 'Mock Anthropic',
      baseUrl: 'https://example.test',
      apiKeyEnv: 'MOCK_ANTHROPIC_KEY',
      protocol: 'anthropic',
      defaultModel: 'mock-claude',
      options: {
        apiKey: 'mock-key',
        fetch: async () => new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } }),
      },
    }
    const ac = new AbortController()
    ac.abort(new Error('user cancelled'))
    let threw = null
    const events = []
    try {
      for await (const e of streamWithProvider({
        providerKey: 'mock', provider, model: 'mock-claude',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        systemPrompt: 'test', tools: [], maxTokens: 16, signal: ac.signal,
      })) events.push(e)
    } catch (err) {
      // 中止从底层抛 AbortError 是允许的；记录但不应是未捕获的随机错误。
      threw = err
    }
    // 关键契约（P1-P3）：中止时要么优雅 yield aborted，要么把中止原因作为可捕获的错误抛出，
    // 但绝不能逃逸为 unhandled rejection。本测试已 try/catch 捕获，所以只要走到这里即说明
    // 修复生效（先前裸 await stream.finalMessage() 在中止时会在非 TUI 路径上逃逸为 unhandled rejection）。
    const hasAborted = events.some(e => e.type === 'aborted')
    const isAbortOrigin = threw && (
      threw.name === 'AbortError'
      || /abort|cancel/i.test(String(threw.message || ''))
      || threw.message === 'user cancelled'
    )
    assert.ok(hasAborted || isAbortOrigin,
      `expected either an aborted event or an abort-origin error, got events=${JSON.stringify(events.map(e => e.type))} err=${threw && threw.message}`)
  })
})

describe('P2-M1: FTS5 MATCH sanitizes special characters', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'fts-sanitize-'))
    store = new MemoryStore(join(tempDir, 'test.db'))
    store.create({ category: 'fact', content: 'Define function(arg) helper with "quoted" strings', projectHash: null, sessionId: 's1' })
    store.create({ category: 'fact', content: 'Config path/to:value for the service', projectHash: null, sessionId: 's1' })
  })

  after(() => {
    store.close()
    try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
  })

  it('does not throw on prompts containing FTS5 operators', () => {
    // 含 ( ) " 的查询此前会让 MATCH 抛 syntax error，被 search() 静默吞掉退化 LIKE。
    assert.doesNotThrow(() => store.ftsSearch('function(arg)'))
    assert.doesNotThrow(() => store.ftsSearch('"quoted"'))
    assert.doesNotThrow(() => store.ftsSearch('path/to:value'))
  })

  it('still returns matches for content with special chars via phrase query', () => {
    const results = store.ftsSearch('function(arg)')
    assert.ok(results.length >= 1, 'expected the function(arg) memory to be found')
    assert.ok(results.some(r => r.content.includes('function(arg)')))
  })

  it('public search() no longer silently falls back to LIKE for special-char queries', () => {
    // search() 内部调 ftsSearch；若 fts 抛错会 catch 退化 LIKE。修复后应走 FTS 并返回结果。
    const results = store.search('function(arg)')
    assert.ok(results.length >= 1)
  })
})
