import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.buildStatusLineView === 'function'
} catch {
  distOk = false
}

function runtime(overrides = {}) {
  return {
    model: 'provider-with-a-very-long-model-name/claude-code-compatible-ultra-long-model',
    providerName: 'very-long-provider-display-name',
    mode: 'build',
    permissionMode: 'acceptEdits',
    sessionId: 'session-status-line-1234567890',
    version: '1.0.0',
    cwd: 'D:/Desktop/chovy-code',
    ...overrides,
  }
}

function metrics(overrides = {}) {
  return {
    tokens: 1234567,
    contextPercent: 82.4,
    costUSD: 0.0123,
    toolsRunning: 0,
    toolsDone: 0,
    compactCount: 0,
    lastTool: null,
    lastEvent: 'Ready',
    ...overrides,
  }
}

describe('React TUI status line helpers', { skip: !distOk }, () => {
  it('keeps long runtime labels within the requested width', () => {
    const view = tui.buildStatusLineView({ runtime: runtime(), metrics: metrics(), width: 60 })

    assert.ok(view.text.length <= 60, `status line overflowed: ${view.text.length}`)
    assert.ok(view.text.includes('ctx 82%'), view.text)
    assert.ok(view.text.includes('$0.0123'), view.text)
    assert.ok(view.text.includes('s:session-'), view.text)
  })

  it('falls back to a bounded minimal line for very narrow widths', () => {
    const view = tui.buildStatusLineView({ runtime: runtime(), metrics: metrics(), width: 24 })

    assert.ok(view.text.length <= 24, `status line overflowed: ${view.text.length}`)
    assert.ok(view.text.length > 0)
  })

  it('formats cost, tokens, and percent defensively', () => {
    assert.equal(tui.formatStatusCost(0.01234), '$0.0123')
    assert.equal(tui.formatStatusCost(2), '$2.00')
    assert.equal(tui.formatStatusTokens(12500), '13k')
    assert.equal(tui.formatStatusTokens(1234567), '1.2m')
    assert.equal(tui.normalizeStatusPercent(120), 100)
    assert.equal(tui.normalizeStatusPercent(-5), 0)
  })
})
