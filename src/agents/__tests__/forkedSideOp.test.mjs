// ============================================================
// P2.4 forkedSideOp + permissionMailbox 测试
// ============================================================

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { forkedSideOp, forkedSideOps, extractMemorySideOp } from '../forkedSideOp.mjs'
import { PermissionMailbox, createPermissionMailbox } from '../permissionMailbox.mjs'
import { EventBus } from '../../bus/EventBus.mjs'

// ---------- forkedSideOp ----------

describe('P2.4 forkedSideOp', () => {
  test('无父引擎时返回 ok:false', async () => {
    const r = await forkedSideOp({ parentEngine: null, prompt: 'test' })
    assert.equal(r.ok, false)
    assert.match(r.error, /no parent engine/)
  })

  test('复用父引擎 provider 配置派生查询（mock provider）', async () => {
    // 构造一个返回固定文本的 mock provider（OpenAI 协议）
    const chunks = [
      { id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'forked result' }, finish_reason: null }] },
      { id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    ]
    const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
    const mockProvider = {
      name: 'Mock', baseUrl: 'https://mock.test/v1', apiKeyEnv: 'MOCK_FORK_KEY',
      protocol: 'openai', defaultModel: 'mock-model', contextWindow: 128_000, models: ['mock-model'],
      options: { apiKey: 'mock-key', fetch: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }) },
    }

    const parentEngine = {
      providerKey: 'mock', model: 'mock-model', provider: mockProvider, runtimeConfig: {},
    }

    const r = await forkedSideOp({ parentEngine, prompt: 'summarize this', maxTokens: 100 })
    assert.equal(r.ok, true)
    assert.match(r.text, /forked result/)
  })

  test('forkedSideOps 批量并行，单个失败不影响其它', async () => {
    const okProvider = {
      name: 'M', baseUrl: 'https://m.test/v1', apiKeyEnv: 'MOCK_OK',
      protocol: 'openai', defaultModel: 'm', contextWindow: 128000, models: ['m'],
      options: { apiKey: 'k', fetch: async () => new Response(
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ) },
    }
    const parentEngine = { providerKey: 'mock', model: 'm', provider: okProvider, runtimeConfig: {} }

    const results = await forkedSideOps([
      { parentEngine, prompt: 'a' },
      { parentEngine: null, prompt: 'b' }, // 这个会失败
      { parentEngine, prompt: 'c' },
    ])
    assert.equal(results.length, 3)
    assert.equal(results[0].ok, true)
    assert.equal(results[1].ok, false, '无父引擎的失败')
    assert.equal(results[2].ok, true)
  })

  test('extractMemorySideOp 解析 JSON 输出', async () => {
    const jsonResp = JSON.stringify({ facts: ['uses ESM'], decisions: ['adopt zod'], rules: ['no .ts files'] })
    const provider = {
      name: 'M', baseUrl: 'https://m.test/v1', apiKeyEnv: 'MOCK_MEM',
      protocol: 'openai', defaultModel: 'm', contextWindow: 128000, models: ['m'],
      options: { apiKey: 'k', fetch: async () => new Response(
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: jsonResp }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ) },
    }
    const parentEngine = { providerKey: 'mock', model: 'm', provider, runtimeConfig: {} }
    const r = await extractMemorySideOp(parentEngine, 'we decided to use zod for validation')
    assert.equal(r.ok, true)
    assert.ok(r.parsed)
    assert.deepEqual(r.parsed.facts, ['uses ESM'])
  })
})

// ---------- permissionMailbox ----------

describe('P2.4 permissionMailbox', () => {
  let bus
  beforeEach(() => { bus = new EventBus() })
  afterEach(() => { bus.removeAllListeners() })

  test('worker request → leader 决策 → worker 收到结果', async () => {
    const mailbox = new PermissionMailbox(bus, { timeoutMs: 5000 })
    mailbox.startListening(async (request) => {
      assert.equal(request.toolName, 'FileWrite')
      return { allowed: true, reason: 'approved by leader' }
    })

    const decision = await mailbox.request({
      actorId: 'worker-1',
      toolName: 'FileWrite',
      input: { file_path: '/a' },
    })
    assert.equal(decision.allowed, true)
    assert.match(decision.reason, /approved by leader/)
    mailbox.stopListening()
  })

  test('leader 拒绝时 worker 收到 allowed:false', async () => {
    const mailbox = new PermissionMailbox(bus, { timeoutMs: 5000 })
    mailbox.startListening(async () => ({ allowed: false, reason: 'destructive op denied' }))

    const decision = await mailbox.request({
      actorId: 'worker-2', toolName: 'Bash', input: { command: 'rm -rf /' },
    })
    assert.equal(decision.allowed, false)
    mailbox.stopListening()
  })

  test('无 leader 监听时 worker 超时后保守拒绝', async () => {
    const mailbox = new PermissionMailbox(bus, { timeoutMs: 100 })
    // 不 startListening
    const decision = await mailbox.request({
      actorId: 'worker-3', toolName: 'FileEdit', input: {},
    })
    assert.equal(decision.allowed, false)
    assert.match(decision.reason, /timed out/i)
  })

  test('leader handler 抛错时 worker 收到拒绝', async () => {
    const mailbox = new PermissionMailbox(bus, { timeoutMs: 5000 })
    mailbox.startListening(async () => { throw new Error('leader crashed') })

    const decision = await mailbox.request({
      actorId: 'worker-4', toolName: 'Bash', input: {},
    })
    assert.equal(decision.allowed, false)
    assert.match(decision.reason, /leader handler error/)
    mailbox.stopListening()
  })

  test('clear 唤起所有 pending 请求为拒绝', async () => {
    const mailbox = new PermissionMailbox(bus, { timeoutMs: 60000 })
    // 不 startListening，让请求挂起
    const reqPromise = mailbox.request({
      actorId: 'worker-5', toolName: 'FileWrite', input: {},
    })
    // 立即 clear
    mailbox.clear()
    const decision = await reqPromise
    assert.equal(decision.allowed, false)
    assert.match(decision.reason, /cleared/)
  })

  test('createPermissionMailbox 工厂创建可用实例', () => {
    const mailbox = createPermissionMailbox(bus)
    assert.ok(mailbox instanceof PermissionMailbox)
    assert.equal(mailbox.eventBus, bus)
  })
})
