import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.applyPromptKey === 'function'
} catch {
  distOk = false
}

describe('React TUI prompt editor helpers', { skip: !distOk }, () => {
  it('inserts at the cursor and renders cursor segments', () => {
    let state = tui.createPromptEditorState('alpha gamma', 6)
    state = tui.insertPromptText(state, 'beta ')

    assert.deepEqual(state, { text: 'alpha beta gamma', cursor: 11 })
    assert.deepEqual(tui.splitPromptAtCursor(state), {
      before: 'alpha beta ',
      cursor: 'g',
      after: 'amma',
      atEnd: false,
    })
  })

  it('deletes whole unicode code points instead of surrogate halves', () => {
    let state = tui.createPromptEditorState('a🀀b', 2)
    state = tui.deletePromptBackward(state)

    assert.deepEqual(state, { text: 'ab', cursor: 1 })
    assert.equal(tui.promptTextLength('a🀀b'), 3)
  })

  it('moves across lines while preserving column where possible', () => {
    let state = tui.createPromptEditorState('abcd\nxy\n12345', 3)
    state = tui.movePromptDown(state)
    assert.deepEqual(state, { text: 'abcd\nxy\n12345', cursor: 7 })

    state = tui.movePromptDown(state)
    assert.deepEqual(state, { text: 'abcd\nxy\n12345', cursor: 10 })

    state = tui.movePromptUp(state)
    assert.deepEqual(state, { text: 'abcd\nxy\n12345', cursor: 7 })
  })

  it('handles line and word editing key actions', () => {
    let state = tui.createPromptEditorState('alpha beta gamma', 6)

    state = tui.applyPromptKey(state, { name: 'f', alt: true }).state
    assert.equal(state.cursor, 10)

    state = tui.applyPromptKey(state, { name: 'left', ctrl: true }).state
    assert.equal(state.cursor, 6)

    state = tui.applyPromptKey(state, { name: 'right', ctrl: true }).state
    assert.equal(state.cursor, 10)

    state = tui.applyPromptKey(state, { name: 'd', alt: true }).state
    assert.deepEqual(state, { text: 'alpha beta', cursor: 10 })

    state = tui.applyPromptKey(state, { name: 'w', ctrl: true }).state
    assert.deepEqual(state, { text: 'alpha ', cursor: 6 })

    state = tui.applyPromptKey(state, { name: 'a', ctrl: true }).state
    state = tui.applyPromptKey(state, { name: 'k', ctrl: true }).state
    assert.deepEqual(state, { text: '', cursor: 0 })
  })

  it('maps code point cursor offsets to string indices for autocomplete', () => {
    assert.equal(tui.codePointOffsetToStringIndex('🀀 /mo', 4), 5)
  })
})
