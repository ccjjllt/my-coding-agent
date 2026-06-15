// ============================================================
// defects.test.mjs — 阶段 2 正确性缺陷修复的回归测试
//
// 覆盖 D3（aborted 不再误报 error，走 cancelled）、D5（thinking 事件透传与渲染）。
// 复用 tui-runtime.test.mjs 的轻量 runtime 构造模式（Object.create(prototype)）。
// ============================================================

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TUIRuntime, renderPermissionPrompt } from '../runtime/TUIRuntime.mjs'

function makeAppStub() {
  return {
    messages: [],
    successes: [],
    errors: [],
    assistantFinished: [],
    liveAssistant: '',
    liveThinking: '',
    toolEvents: [],
    _toolSeq: 0,
    metrics: { toolsRunning: 0, toolsDone: 0, lastEvent: 'Ready' },
    addMessage(role, content, options = {}) {
      this.messages.push({ role, content: String(content || ''), kind: options.kind })
    },
    appendAssistantDelta(text) { this.liveAssistant += text || ''; this.metrics.lastEvent = 'Streaming response' },
    appendThinkingDelta(text) { this.liveThinking = (this.liveThinking || '') + (text || ''); this.metrics.lastEvent = 'Thinking' },
    finishThinkingMessage() {
      const text = (this.liveThinking || '').trimEnd()
      this.liveThinking = ''
      if (text) this.addMessage('assistant', text, { kind: 'thinking' })
    },
    finishAssistantMessage(options = {}) {
      this.assistantFinished.push(options)
      const text = this.liveAssistant.trimEnd()
      this.liveAssistant = ''
      if (text) this.addMessage('assistant', text, options)
    },
    showThinking(message) { this.metrics.lastEvent = message },
    markCancelled(message) { this.metrics.lastEvent = message },
    markError(message) { this.errors.push(message); this.metrics.lastEvent = message },
    markSuccess(message) { this.successes.push(message); this.metrics.lastEvent = message },
    clearMessages() { this.messages = [] },
    startActivity(message) { this.metrics.lastEvent = message },
    startTool(message) { this.metrics.toolsRunning++; return ++this._toolSeq },
    finishTool() { this.metrics.toolsRunning = Math.max(0, this.metrics.toolsRunning - 1); this.metrics.toolsDone++ },
    updateMetrics(patch = {}) { this.metrics = { ...this.metrics, ...patch } },
    setSession() {}, setRuntime() {}, setStatus() {},
  }
}

function makeRuntime({ app, events }) {
  const engine = {
    stats: { totalInputTokens: 1, totalOutputTokens: 2, totalCostUSD: 0 },
    getStats: () => ({ totalInputTokens: 1, totalOutputTokens: 2, totalCostUSD: 0 }),
    getContextStatus: () => ({ percent: 0, compactCount: 0 }),
    submitMessage: async function* () { for (const event of events) yield event },
  }
  const runtime = Object.create(TUIRuntime.prototype)
  Object.assign(runtime, {
    cwd: process.cwd(),
    app,
    inputProcessor: {
      parse: async (text) => ({ type: 'prompt', content: text }),
    },
    resolved: { model: 'test-model', providerKey: 'test', provider: { name: 'Test Provider' } },
    config: {},
    currentSession: { id: 'session-test' },
    persist: () => true,
    getEngine: () => engine,
  })
  return runtime
}

describe('D3: aborted events render as cancelled (not error)', () => {
  it('aborted engine event sets cancelled state and a single abort message after the assistant turn', async () => {
    const app = makeAppStub()
    const runtime = makeRuntime({
      app,
      events: [
        { type: 'text_delta', data: { text: 'partial output' } },
        { type: 'aborted', data: { reason: 'user cancelled' } },
      ],
    })
    await runtime.handleSubmit('hello')
    // 中断后状态是 cancelled 文案，而非 error
    assert.equal(app.metrics.lastEvent, 'Turn cancelled: user cancelled')
    assert.equal(app.errors.length, 0, 'aborted should not record an error')
    assert.equal(app.successes.length, 0)
    // 顺序：助手消息在前，中断系统消息在后（仅一条）
    assert.deepEqual(app.messages.map(m => [m.role, m.kind, m.content]), [
      ['assistant', undefined, 'partial output'],
      ['system', 'abort', 'Turn cancelled: user cancelled'],
    ])
  })
})

describe('D5: thinking/reasoning events render as a thinking block', () => {
  it('thinking_delta events accumulate and precipitate as a kind:thinking message on thinking_stop', async () => {
    const app = makeAppStub()
    const runtime = makeRuntime({
      app,
      events: [
        { type: 'thinking_start', data: {} },
        { type: 'thinking_delta', data: { text: 'Let me reason about this. ' } },
        { type: 'thinking_delta', data: { text: 'The answer is 42.' } },
        { type: 'thinking_stop', data: {} },
        { type: 'text_delta', data: { text: 'The answer is 42.' } },
      ],
    })
    await runtime.handleSubmit('what is the answer')
    const kinds = app.messages.map(m => m.kind)
    assert.ok(kinds.includes('thinking'), `expected a thinking message, got kinds: ${kinds.join(',')}`)
    const thinkingMsg = app.messages.find(m => m.kind === 'thinking')
    assert.equal(thinkingMsg.content, 'Let me reason about this. The answer is 42.')
  })

  it('thinking_stop with no accumulated thinking produces no thinking message', async () => {
    const app = makeAppStub()
    const runtime = makeRuntime({
      app,
      events: [
        { type: 'thinking_stop', data: {} },
        { type: 'text_delta', data: { text: 'reply' } },
      ],
    })
    await runtime.handleSubmit('hi')
    assert.ok(!app.messages.some(m => m.kind === 'thinking'), 'empty thinking should not precipitate a message')
  })
})

describe('renderPermissionPrompt (regression)', () => {
  it('renders a tool name, decision message, and reason', () => {
    const out = renderPermissionPrompt({ name: 'Bash' }, { command: 'ls' }, { message: 'needs approval', reason: 'destructive' })
    assert.match(out, /Bash/)
    assert.match(out, /needs approval/)
    assert.match(out, /destructive/)
  })
})
