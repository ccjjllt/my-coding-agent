import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

import { QueryEngine } from './QueryEngine.mjs'
import { createUserMessage, createAssistantMessage } from './messageUtils.mjs'
import { getEventBus } from '../bus/index.mjs'

describe('QueryEngine maintenance hooks', () => {
  let dir
  let bus

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'query-engine-test-'))
    bus = getEventBus()
    bus.clearLog()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    bus.clearLog()
  })

  it('saves a session-scoped checkpoint after a turn', async () => {
    const engine = new QueryEngine({
      tools: [],
      cwd: dir,
      model: 'test-model',
      providerKey: 'test',
      provider: { name: 'test', contextWindow: 120000 },
      sessionId: 'ses-maint',
    })
    engine.messages.push(createUserMessage('Implement durable context.'))
    engine.messages.push(createAssistantMessage([{ type: 'text', text: 'Durable context implemented.' }]))
    engine.stats.turnCount = 1

    assert.equal(await engine._saveCheckpoint('test'), true)

    const checkpoint = await readFile(join(dir, '.claude', 'memory', 'sessions', 'ses-maint', 'checkpoint.md'), 'utf-8')
    assert.ok(checkpoint.includes('Implement durable context.'))
    assert.ok(checkpoint.includes('Durable context implemented.'))
    assert.equal(bus.getEventLog('checkpoint:saved').length, 1)
  })

  it('schedules automatic Dream and Distill on configured turn intervals', () => {
    const engine = new QueryEngine({
      tools: [],
      cwd: dir,
      model: 'test-model',
      providerKey: 'test',
      provider: { name: 'test', contextWindow: 120000 },
      sessionId: 'ses-evolve',
      autoDream: { enabled: true, everyTurns: 2 },
      autoDistill: { enabled: true, everyTurns: 4 },
    })
    engine.stats.turnCount = 4

    const triggered = engine._maybeTriggerSelfEvolution('test')

    assert.deepEqual(triggered, { dream: true, distill: true })
    assert.equal(bus.getEventLog('dream:auto:start').length, 1)
    assert.equal(bus.getEventLog('distill:auto:start').length, 1)
  })
})
