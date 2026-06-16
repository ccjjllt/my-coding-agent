import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.buildHeaderView === 'function'
} catch {
  distOk = false
}

function runtime(overrides = {}) {
  return {
    model: 'minimax/MiniMax-M2.7',
    providerName: 'provider-with-a-very-long-display-name-that-could-wrap',
    mode: 'build',
    permissionMode: 'acceptEdits',
    sessionId: 'session-frame-chrome-1234567890',
    version: '1.0.0',
    cwd: 'D:/Desktop/chovy-code',
    ...overrides,
  }
}

describe('React TUI frame chrome helpers', { skip: !distOk }, () => {
  it('keeps long header labels within the requested width', () => {
    const view = tui.buildHeaderView({
      version: '1.0.0',
      runtime: runtime(),
      width: 60,
    })

    assert.ok(view.text.length <= 60, `header overflowed: ${view.text.length}`)
    assert.ok(view.rule.length <= 60, `header rule overflowed: ${view.rule.length}`)
    assert.ok(view.text.includes('Chovy Code'))
  })

  it('keeps prompt hints and badges within a narrow main column', () => {
    const view = tui.buildPromptHintView({
      mode: 'build',
      permissionMode: 'acceptEdits',
      width: 60,
    })

    assert.ok(view.text.length <= 60, `prompt hint overflowed: ${view.text.length}`)
    assert.ok(view.text.includes('[build]'), view.text)
    assert.ok(view.text.includes('[acceptEdits]'), view.text)
  })

  it('falls back to bounded badges for very narrow prompt hints', () => {
    const view = tui.buildPromptHintView({
      mode: 'coordinator-mode-with-long-label',
      permissionMode: 'bypassPermissions',
      width: 24,
    })

    assert.ok(view.text.length <= 24, `prompt hint overflowed: ${view.text.length}`)
    assert.ok(view.text.length > 0)
  })
})
