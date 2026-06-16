#!/usr/bin/env node

import assert from 'node:assert/strict'

import { proxyStream } from '../src/proxy/proxyStream.mjs'
import { ProviderHealthRegistry } from '../src/proxy/failover.mjs'
import { InProcessBackend } from '../src/coordinator/swarmRunner.mjs'
import { PROVIDERS } from '../src/services/providers.mjs'
import { runTools } from '../src/services/tool-orchestration.mjs'

const PROVIDER_ENV_KEYS = Object.values(PROVIDERS)
  .map(provider => provider.apiKeyEnv)
  .filter(Boolean)

function openAIEventStream(chunks) {
  return chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n'
}

function successSSEFetch(text) {
  const body = openAIEventStream([
    {
      id: 'chatcmpl-runtime-smoke',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
    },
    {
      id: 'chatcmpl-runtime-smoke',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    },
  ])
  return async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function transientErrorFetch(status = 503) {
  return async () => new Response('temporary outage', { status })
}

function failingAfterFirstChunkFetch(text) {
  const encoder = new TextEncoder()
  const firstChunk = [
    `data: ${JSON.stringify({
      id: 'chatcmpl-runtime-smoke-partial',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
    })}`,
    '',
  ].join('\n') + '\n'

  return async () => {
    let sent = false
    const stream = new ReadableStream({
      pull(controller) {
        if (!sent) {
          sent = true
          controller.enqueue(encoder.encode(firstChunk))
          return
        }
        const err = new Error('stream interrupted after first output')
        err.status = 503
        controller.error(err)
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
}

function mockOpenAIProvider(fetchImpl) {
  return {
    name: 'Runtime Smoke OpenAI',
    baseUrl: 'https://runtime-smoke.invalid/v1',
    apiKeyEnv: 'RUNTIME_SMOKE_API_KEY',
    protocol: 'openai',
    defaultModel: 'runtime-smoke-model',
    models: ['runtime-smoke-model'],
    options: {
      apiKey: 'runtime-smoke-key',
      fetch: fetchImpl,
    },
  }
}

async function collect(generator) {
  const events = []
  for await (const event of generator) events.push(event)
  return events
}

async function withDeadline(label, promise, timeoutMs = 10_000) {
  let timeoutId
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(`${label} exceeded ${timeoutMs}ms`)), timeoutMs)
      }),
    ])
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

async function withIsolatedProviderState(fn) {
  const savedEnv = new Map(PROVIDER_ENV_KEYS.map(key => [key, process.env[key]]))
  const savedKimiOptions = PROVIDERS.kimi?.options
  for (const key of PROVIDER_ENV_KEYS) delete process.env[key]
  try {
    await fn()
  } finally {
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    if (PROVIDERS.kimi) PROVIDERS.kimi.options = savedKimiOptions
  }
}

async function runToolStormSmoke() {
  let running = 0
  let maxRunning = 0
  const tool = {
    name: 'ReadOnly',
    isReadOnly: () => true,
    call: async (input) => {
      running += 1
      maxRunning = Math.max(maxRunning, running)
      await new Promise(resolve => setTimeout(resolve, input.delayMs))
      running -= 1
      return { output: `${input.index}:` + 'x'.repeat(1_200) }
    },
  }
  const calls = Array.from({ length: 120 }, (_, index) => ({
    id: `toolu_storm_${index}`,
    name: 'ReadOnly',
    input: { index, delayMs: index % 4 },
  }))

  const events = await withDeadline('tool storm smoke', collect(runTools(
    calls,
    [tool],
    {
      cwd: process.cwd(),
      maxConcurrentReadTools: 16,
      maxToolResultBatchChars: 18_000,
      toolTimeoutMs: 5_000,
    },
    { check: async () => ({ allowed: true }) },
  )))

  const results = events.filter(event => event.type === 'tool_result').map(event => event.data)
  assert.equal(maxRunning, 16)
  assert.equal(results.length, calls.length)
  assert.deepEqual(
    results.map(result => result.message.content[0].tool_use_id),
    calls.map(call => call.id),
  )
  assert.ok(results.filter(result => result.metadata?.truncatedByBatchBudget).length > 90)
}

async function runToolTimeoutSmoke() {
  let signalAborted = false
  const tool = {
    name: 'ReadOnly',
    isReadOnly: () => true,
    call: async (_input, context) => new Promise(() => {
      context.signal.addEventListener('abort', () => {
        signalAborted = true
      }, { once: true })
    }),
  }

  const events = await withDeadline('tool timeout smoke', collect(runTools(
    [{ id: 'toolu_timeout_gate', name: 'ReadOnly', input: {} }],
    [tool],
    { cwd: process.cwd(), toolTimeoutMs: 25 },
    { check: async () => ({ allowed: true }) },
  )), 2_000)

  const result = events.find(event => event.type === 'tool_result')?.data
  assert.ok(result, 'timed-out tool result must be emitted')
  assert.equal(result.message.content[0].is_error, true)
  assert.equal(result.metadata?.timedOut, true)
  assert.equal(result.metadata?.timeoutMs, 25)
  assert.equal(signalAborted, true)
}

async function runProviderFailoverSmoke() {
  await withIsolatedProviderState(async () => {
    let backupCalls = 0
    PROVIDERS.kimi.options = {
      apiKey: 'runtime-smoke-kimi-key',
      fetch: async (...args) => {
        backupCalls += 1
        return successSSEFetch('fallback ok')(...args)
      },
    }

    const health = new ProviderHealthRegistry()
    const primary = mockOpenAIProvider(transientErrorFetch(503))
    const events = await withDeadline('provider failover smoke', collect(proxyStream({
      providerKey: 'glm',
      model: 'glm-4-plus',
      provider: primary,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
      systemPrompt: 'runtime smoke',
      tools: [],
      maxTokens: 8,
      healthRegistry: health,
    })))

    assert.equal(backupCalls, 1)
    assert.equal(events.filter(event => event.type === 'proxy:failover').length, 1)
    assert.equal(events.filter(event => event.type === 'text_delta').map(event => event.data.text).join(''), 'fallback ok')
    assert.equal(health.getStatus('glm').healthy, false)
  })
}

async function runPartialOutputNoFailoverSmoke() {
  await withIsolatedProviderState(async () => {
    let backupCalls = 0
    PROVIDERS.kimi.options = {
      apiKey: 'runtime-smoke-kimi-key',
      fetch: async (...args) => {
        backupCalls += 1
        return successSSEFetch('should not be used')(...args)
      },
    }

    const health = new ProviderHealthRegistry()
    const primary = mockOpenAIProvider(failingAfterFirstChunkFetch('partial '))
    const events = []
    await assert.rejects(async () => {
      for await (const event of proxyStream({
        providerKey: 'glm',
        model: 'glm-4-plus',
        provider: primary,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        systemPrompt: 'runtime smoke',
        tools: [],
        maxTokens: 8,
        healthRegistry: health,
      })) {
        events.push(event)
      }
    }, /stream interrupted after first output/)

    assert.equal(backupCalls, 0)
    assert.equal(events.filter(event => event.type === 'proxy:failover').length, 0)
    assert.equal(events.filter(event => event.type === 'text_delta').map(event => event.data.text).join(''), 'partial ')
    assert.equal(health.getStatus('glm').healthy, true)
  })
}

async function runBackendPermissionSmoke() {
  const backend = new InProcessBackend()
  const cwd = process.cwd()

  const defaultResult = await backend.spawn({ agentId: 'runtime-smoke-default-permission', cwd })
  const defaultEngine = backend.agents.get(defaultResult.agentId)?.engine
  assert.equal(defaultEngine?.permissionCtx?.mode, 'default')
  assert.equal(defaultEngine?.permissionCtx?.cwd, cwd)

  const explicitResult = await backend.spawn({
    agentId: 'runtime-smoke-explicit-permission',
    cwd,
    permissionMode: 'bypassPermissions',
  })
  const explicitEngine = backend.agents.get(explicitResult.agentId)?.engine
  assert.equal(explicitEngine?.permissionCtx?.mode, 'bypassPermissions')
  assert.equal(explicitEngine?.permissionCtx?.cwd, cwd)

  await backend.terminate(defaultResult.agentId, 'runtime smoke done')
  await backend.terminate(explicitResult.agentId, 'runtime smoke done')
}

const smokes = [
  ['tool storm', runToolStormSmoke],
  ['tool timeout', runToolTimeoutSmoke],
  ['provider failover', runProviderFailoverSmoke],
  ['partial output no failover', runPartialOutputNoFailoverSmoke],
  ['backend permission defaults', runBackendPermissionSmoke],
]

try {
  for (const [name, run] of smokes) {
    await run()
    console.log(`[runtime-smoke] ${name} OK`)
  }
  console.log('[runtime-smoke] all runtime smoke checks passed')
} catch (err) {
  console.error(`[runtime-smoke] ${err?.message || err}`)
  process.exitCode = 1
}
