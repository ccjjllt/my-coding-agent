// React TUI keyboard dispatch (O1) - pure-function priority chain.
// Verifies dispatchKeyboardEvent maps keyboard events to the correct
// KeyboardAction sequence across the 10-level priority chain. Imports the
// public symbol from the built dist bundle, mirroring every other TUI test.

import test from 'node:test'
import assert from 'node:assert/strict'

const { dispatchKeyboardEvent } = await import('../../../dist/tui/index.mjs')

function snap(overrides = {}) {
  return {
    picker: null,
    pickerQuery: '',
    pendingDialog: false,
    suggestion: { visible: false, type: null },
    isAtStart: false,
    isAtEnd: false,
    text: '',
    ...overrides,
  }
}

function ev(input, key = {}, name) {
  return { input: input || '', key: { ...key }, name }
}

test('dispatch: help picker scroll/close', () => {
  const s = snap({ picker: { kind: 'help' } })
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { upArrow: true }, 'up')), [
    { type: 'help.scroll', delta: -1 },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { downArrow: true }, 'down')), [
    { type: 'help.scroll', delta: 1 },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { pageUp: true }, 'pageup')), [
    { type: 'help.scroll', delta: -10 },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { pageDown: true }, 'pagedown')), [
    { type: 'help.scroll', delta: 10 },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('q', {})), [{ type: 'help.close' }])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { escape: true }, 'escape')), [
    { type: 'help.close' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { return: true })), [{ type: 'help.close' }])
})

test('dispatch: model picker type-ahead + nav + confirm/cancel', () => {
  const s = snap({ picker: { kind: 'model' } })
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { upArrow: true }, 'up')), [
    { type: 'picker.up' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { downArrow: true }, 'down')), [
    { type: 'picker.down' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { return: true })), [
    { type: 'picker.confirm' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { escape: true }, 'escape')), [
    { type: 'picker.cancel' },
  ])
  assert.deepEqual(
    dispatchKeyboardEvent({ ...s, pickerQuery: 'so' }, ev('', { escape: true }, 'escape')),
    [{ type: 'picker.queryClear' }]
  )
  assert.deepEqual(dispatchKeyboardEvent(s, ev('a', {})), [
    { type: 'picker.queryAppend', ch: 'a' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { backspace: true })), [
    { type: 'picker.queryBackspace' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { tab: true })), [])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('a', { ctrl: true })), [])
})

test('dispatch: pendingDialog forwards to dialog navigator', () => {
  const s = snap({ pendingDialog: true })
  assert.deepEqual(dispatchKeyboardEvent(s, ev('y', {})), [
    { type: 'dialog.key', name: 'y', char: 'y' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { return: true })), [
    { type: 'dialog.key', name: 'return', char: '' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(s, ev('', { escape: true }, 'escape')), [
    { type: 'dialog.key', name: 'escape', char: '' },
  ])
})

test('dispatch: suggestion list nav + accept (Tab/Enter for command)', () => {
  const cmd = snap({ suggestion: { visible: true, type: 'command' } })
  const file = snap({ suggestion: { visible: true, type: 'file' } })
  assert.deepEqual(dispatchKeyboardEvent(cmd, ev('', { upArrow: true }, 'up')), [
    { type: 'suggestion.up' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(cmd, ev('', { downArrow: true }, 'down')), [
    { type: 'suggestion.down' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(cmd, ev('', { tab: true })), [
    { type: 'suggestion.accept' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(cmd, ev('', { return: true })), [
    { type: 'suggestion.accept' },
  ])
  const fileEnter = dispatchKeyboardEvent({ ...file, text: 'hello' }, ev('', { return: true }))
  assert.deepEqual(fileEnter, [{ type: 'submit' }])
  assert.deepEqual(dispatchKeyboardEvent(cmd, ev('', { escape: true }, 'escape')), [
    { type: 'suggestion.dismiss' },
  ])
})

test('dispatch: history recall vs editor up/down depending on cursor', () => {
  assert.deepEqual(
    dispatchKeyboardEvent(snap({ isAtStart: true }), ev('', { upArrow: true }, 'up')),
    [{ type: 'history.previous' }]
  )
  assert.deepEqual(
    dispatchKeyboardEvent(snap({ isAtStart: false }), ev('', { upArrow: true }, 'up')),
    [{ type: 'editor.up' }]
  )
  assert.deepEqual(
    dispatchKeyboardEvent(snap({ isAtEnd: true }), ev('', { downArrow: true }, 'down')),
    [{ type: 'history.next' }]
  )
  assert.deepEqual(
    dispatchKeyboardEvent(snap({ isAtEnd: false }), ev('', { downArrow: true }, 'down')),
    [{ type: 'editor.down' }]
  )
})

test('dispatch: PgUp/PgDn scroll messages, Ctrl+C/D exit, Ctrl+L clear', () => {
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('', { pageUp: true }, 'pageup')), [
    { type: 'scroll.pageUp' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('', { pageDown: true }, 'pagedown')), [
    { type: 'scroll.pageDown' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('c', { ctrl: true })), [
    { type: 'app.exit' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('d', { ctrl: true })), [
    { type: 'app.exit' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('l', { ctrl: true })), [
    { type: 'screen.clear' },
  ])
})

test('dispatch: Enter submits non-empty, no-op on empty, shift+Enter falls to input.handle', () => {
  assert.deepEqual(dispatchKeyboardEvent(snap({ text: 'hi' }), ev('', { return: true })), [
    { type: 'submit' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(snap({ text: '   ' }), ev('', { return: true })), [])
  assert.deepEqual(
    dispatchKeyboardEvent(snap({ text: 'hi' }), ev('', { return: true, shift: true })),
    [{ type: 'input.handle' }]
  )
})

test('dispatch: printable + left/right + backspace fall through to input.handle by default', () => {
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('a', {})), [{ type: 'input.handle' }])
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('', { leftArrow: true }, 'left')), [
    { type: 'input.handle' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('', { rightArrow: true }, 'right')), [
    { type: 'input.handle' },
  ])
  assert.deepEqual(dispatchKeyboardEvent(snap(), ev('', { backspace: true })), [
    { type: 'input.handle' },
  ])
})

test('dispatch: priority chain - picker > suggestion, picker > dialog', () => {
  const s1 = snap({ picker: { kind: 'model' }, suggestion: { visible: true, type: 'command' } })
  assert.deepEqual(dispatchKeyboardEvent(s1, ev('a', {})), [
    { type: 'picker.queryAppend', ch: 'a' },
  ])
  const s2 = snap({ picker: { kind: 'help' }, pendingDialog: true })
  assert.deepEqual(dispatchKeyboardEvent(s2, ev('', { return: true })), [{ type: 'help.close' }])
  const s3 = snap({ pendingDialog: true })
  assert.deepEqual(dispatchKeyboardEvent(s3, ev('y', {})), [
    { type: 'dialog.key', name: 'y', char: 'y' },
  ])
})
