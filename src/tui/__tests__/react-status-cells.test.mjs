import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.buildStatusLineView === 'function' && typeof tui.fitStatusCells === 'function'
} catch {
  distOk = false
}

function runtime(overrides = {}) {
  return {
    model: 'minimax/MiniMax-M2.7',
    providerName: 'MiniMax',
    providerKey: 'minimax',
    mode: 'build',
    permissionMode: 'default',
    sessionId: 'abcdef0123456789',
    version: '1.0.0',
    cwd: 'D:/repo',
    ...overrides,
  }
}

function metrics(overrides = {}) {
  return {
    tokens: 5400,
    inputTokens: 4000,
    outputTokens: 1400,
    contextPercent: 35,
    costUSD: 0.0123,
    toolsRunning: 0,
    toolsDone: 1,
    compactCount: 0,
    lastTool: null,
    lastEvent: 'Ready',
    ...overrides,
  }
}

describe('React TUI status cells (O3)', { skip: !distOk }, () => {
  it('emits ordered cells including model, provider[key], ctx, in/out tokens', () => {
    const view = tui.buildStatusLineView({ runtime: runtime(), metrics: metrics(), width: 120 })
    const ids = view.cells.map((c) => c.id)
    assert.deepEqual(ids.includes('model'), true)
    assert.deepEqual(ids.includes('provider'), true)
    assert.deepEqual(ids.includes('ctx'), true)
    assert.deepEqual(ids.includes('tokens'), true)
    assert.deepEqual(ids.includes('cost'), true)
    assert.deepEqual(ids.includes('session'), true)
    const provider = view.cells.find((c) => c.id === 'provider')
    assert.ok(provider.text.includes('MiniMax'))
    assert.ok(provider.text.includes('[minimax]'))
    const tokens = view.cells.find((c) => c.id === 'tokens')
    assert.equal(tokens.text, '4.0k/1.4k tok')
  })

  it('drops low-priority cells when the line cannot fit', () => {
    const view = tui.buildStatusLineView({ runtime: runtime(), metrics: metrics(), width: 30 })
    const ids = view.cells.map((c) => c.id)
    // model is highest priority; should always survive
    assert.equal(ids.includes('model'), true)
    // session is lowest priority; gone first
    assert.equal(ids.includes('session'), false)
  })

  it('marks high context as warning/danger', () => {
    const danger = tui.buildStatusLineView({ runtime: runtime(), metrics: metrics({ contextPercent: 92 }), width: 120 })
    const dangerCtx = danger.cells.find((c) => c.id === 'ctx')
    assert.equal(dangerCtx.tone, 'danger')
    const warn = tui.buildStatusLineView({ runtime: runtime(), metrics: metrics({ contextPercent: 75 }), width: 120 })
    const warnCtx = warn.cells.find((c) => c.id === 'ctx')
    assert.equal(warnCtx.tone, 'warning')
  })
})
