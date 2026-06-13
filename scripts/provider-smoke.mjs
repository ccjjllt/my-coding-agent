#!/usr/bin/env node

import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { findConfiguredProvider, resolveProvider, streamWithProvider } from '../src/services/providers.mjs'
import { loadConfig } from '../src/config/index.mjs'

const RELEASE_MATRIX = [
  'anthropic/claude-sonnet-4-20250514',
  'mimo_anthropic/mimo-v2.5-pro',
  'deepseek/deepseek-chat',
  'glm/glm-4-plus',
  'kimi/moonshot-v1-128k',
  'minimax/MiniMax-M2.7',
]

const OPENAI_MIMO_MATRIX_ENTRY = 'mimo/mimo-v2.5-pro'

function loadEnv(cwd = process.cwd()) {
  const envPath = resolve(cwd, '.env')
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf-8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx <= 0) continue
    const key = trimmed.slice(0, idx).trim()
    const value = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '')
    if (key && value && process.env[key] === undefined) process.env[key] = value
  }
}

function hasArg(name) {
  return process.argv.includes(name)
}

function argValue(name) {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function argList(name) {
  const value = argValue(name)
  if (!value) return []
  return value.split(',').map(item => item.trim()).filter(Boolean)
}

function configuredApiKey(selected) {
  return selected.provider.options?.apiKey || process.env[selected.provider.apiKeyEnv]
}

function textFromMessageComplete(message) {
  if (!Array.isArray(message?.content)) return ''
  return message.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('')
}

function eventStream(chunks) {
  return chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n'
}

async function runMockSmoke() {
  const body = eventStream([
    {
      id: 'chatcmpl-smoke',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: null }],
    },
    {
      id: 'chatcmpl-smoke',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    },
  ])
  let sawRequest = false
  const provider = {
    name: 'Mock OpenAI',
    baseUrl: 'https://example.test/v1',
    apiKeyEnv: 'MOCK_OPENAI_KEY',
    protocol: 'openai',
    defaultModel: 'mock-model',
    options: {
      apiKey: 'mock-key',
      fetch: async (_url, init) => {
        sawRequest = true
        const request = JSON.parse(init.body)
        if (request.tools !== undefined) throw new Error('mock smoke expected no tools field')
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      },
    },
  }

  let text = ''
  for await (const event of streamWithProvider({
    providerKey: 'mock',
    provider,
    model: 'mock-model',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK' }] }],
    systemPrompt: 'Smoke test. Reply with OK.',
    tools: [],
    maxTokens: 8,
  })) {
    if (event.type === 'text_delta') text += event.data.text
  }

  if (!sawRequest) throw new Error('mock provider was not called')
  if (!text.includes('OK')) throw new Error(`mock provider returned unexpected text: ${text}`)
  console.log('[provider-smoke] mock provider stream OK')
}

async function loadRuntimeConfig() {
  const cwd = resolve(argValue('--cwd') || process.cwd())
  loadEnv(cwd)
  return loadConfig({ cwd, configPath: argValue('--config') })
}

async function runLiveSmoke() {
  const config = await loadRuntimeConfig()
  const selected = argValue('--model')
    ? resolveProvider(argValue('--model'), config)
    : config.model
      ? resolveProvider(config.model, config)
    : findConfiguredProvider(config)

  if (!selected) {
    throw new Error('live provider smoke requested, but no provider API key is configured')
  }

  return runLiveSmokeForSelected(selected)
}

async function runLiveSmokeForSelected(selected) {
  const attempts = smokeAttempts()
  const diagnostics = []
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const text = await runLiveSmokeAttempt(selected)
      console.log(`[provider-smoke] live provider OK: ${selected.providerKey}/${selected.model}`)
      return text
    } catch (err) {
      diagnostics.push(`attempt ${attempt}: ${err?.message || err}`)
      if (attempt < attempts) await sleep(750)
    }
  }

  throw new Error(
    `live provider failed after ${attempts} attempt(s): ${diagnostics.join('; ')}`,
  )
}

function smokeAttempts() {
  return Math.max(1, Number.parseInt(argValue('--attempts') || '3', 10) || 1)
}

async function runLiveMatrix() {
  const config = await loadRuntimeConfig()
  const strict = hasArg('--strict') || hasArg('--require-all')
  const models = argList('--models')
  const matrix = models.length > 0 ? models : [
    ...RELEASE_MATRIX,
    ...(hasArg('--include-openai-mimo') ? [OPENAI_MIMO_MATRIX_ENTRY] : []),
  ]

  const results = []
  for (const modelRef of matrix) {
    let selected
    try {
      selected = resolveProvider(modelRef, config)
    } catch (err) {
      results.push({ modelRef, status: 'failed', reason: err?.message || String(err) })
      continue
    }

    if (!configuredApiKey(selected)) {
      const reason = `missing ${selected.provider.apiKeyEnv}`
      results.push({ modelRef, status: strict ? 'failed' : 'skipped', reason })
      console.log(`[provider-smoke] matrix ${strict ? 'failed' : 'skipped'}: ${modelRef} (${reason})`)
      continue
    }

    try {
      await runLiveSmokeForSelected(selected)
      results.push({ modelRef, status: 'passed' })
    } catch (err) {
      results.push({ modelRef, status: 'failed', reason: err?.message || String(err) })
    }
  }

  const passed = results.filter(r => r.status === 'passed').length
  const skipped = results.filter(r => r.status === 'skipped').length
  const failed = results.filter(r => r.status === 'failed')
  console.log(`[provider-smoke] matrix summary: ${passed} passed, ${skipped} skipped, ${failed.length} failed`)

  if (failed.length > 0) {
    for (const item of failed) {
      console.error(`[provider-smoke] matrix failure: ${item.modelRef}: ${item.reason}`)
    }
    throw new Error('live provider matrix failed')
  }

  if (passed === 0) {
    throw new Error('live provider matrix had no configured providers to test')
  }
}

async function runLiveSmokeAttempt(selected) {
  let text = ''
  const eventCounts = new Map()
  for await (const event of streamWithProvider({
    providerKey: selected.providerKey,
    provider: selected.provider,
    model: selected.model,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with only OK. No punctuation or extra words.' }] }],
    systemPrompt: 'You are a release smoke test. Reply with only the two letters OK. Do not add punctuation or extra words.',
    tools: [],
    maxTokens: 128,
  })) {
    eventCounts.set(event.type, (eventCounts.get(event.type) || 0) + 1)
    if (event.type === 'text_delta') text += event.data.text
    if (event.type === 'message_complete' && !text) text = textFromMessageComplete(event.data)
  }

  if (!/^\s*OK[.!]?\s*$/i.test(text)) {
    const events = [...eventCounts.entries()].map(([type, count]) => `${type}:${count}`).join(',') || 'none'
    const rendered = text.length ? JSON.stringify(text) : '<empty>'
    throw new Error(`unexpected text ${rendered}; events=${events}`)
  }

  return text
}

async function main() {
  await runMockSmoke()

  const liveRequested = hasArg('--live') || process.env.CHOVY_LIVE_PROVIDER_SMOKE === '1'
  if (hasArg('--matrix')) {
    await runLiveMatrix()
  } else if (liveRequested) {
    await runLiveSmoke()
  } else {
    console.log('[provider-smoke] live provider skipped; pass --live or set CHOVY_LIVE_PROVIDER_SMOKE=1')
  }
}

main().catch(err => {
  console.error(`[provider-smoke] ${err?.message || err}`)
  process.exitCode = 1
})
