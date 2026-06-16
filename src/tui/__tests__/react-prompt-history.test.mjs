import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.addPromptHistoryEntry === 'function'
} catch {
  distOk = false
}

describe('React TUI prompt history helpers', { skip: !distOk }, () => {
  it('records non-empty prompts with a bounded history', () => {
    let entries = []
    entries = tui.addPromptHistoryEntry(entries, 'first', 2)
    entries = tui.addPromptHistoryEntry(entries, 'first', 2)
    entries = tui.addPromptHistoryEntry(entries, 'second', 2)
    entries = tui.addPromptHistoryEntry(entries, 'third', 2)
    entries = tui.addPromptHistoryEntry(entries, '   ', 2)

    assert.deepEqual(entries, ['second', 'third'])
  })

  it('navigates older/newer history and restores the draft', () => {
    let state = tui.createPromptHistoryState(['first', 'second'])

    let result = tui.navigatePromptHistory(state, 'draft text', -1)
    assert.equal(result.text, 'second')
    assert.equal(result.state.index, 1)
    assert.equal(result.state.draft, 'draft text')

    result = tui.navigatePromptHistory(result.state, result.text, -1)
    assert.equal(result.text, 'first')
    assert.equal(result.state.index, 0)

    result = tui.navigatePromptHistory(result.state, result.text, 1)
    assert.equal(result.text, 'second')
    assert.equal(result.state.index, 1)

    result = tui.navigatePromptHistory(result.state, result.text, 1)
    assert.equal(result.text, 'draft text')
    assert.equal(result.state.index, null)
  })

  it('keeps the history hint width bounded', () => {
    const view = tui.buildPromptHintView({
      mode: 'build',
      permissionMode: 'default',
      width: 100,
    })

    assert.ok(view.text.length <= 100, view.text)
    assert.match(view.text, /Up history/)
  })
})
