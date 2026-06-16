import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let tui
let distOk = false
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.acceptSuggestion === 'function' && typeof tui.codePointOffsetToStringIndex === 'function'
} catch {
  distOk = false
}

describe('Autocomplete acceptance with multi-byte prefixes (O6)', { skip: !distOk }, () => {
  it('accepts a slash command on a new line after a CJK + emoji prefix', () => {
    const text = '看看 🚀\n/hel'
    const cursorString = tui.codePointOffsetToStringIndex(text, Array.from(text).length)
    const trigger = tui.detectCommandTrigger(text, cursorString)
    assert.ok(trigger, 'expected /hel to register as a command trigger')
    const suggestion = {
      visible: true,
      type: 'command',
      items: [{ name: 'help' }],
      selectedIndex: 0,
      trigger,
    }
    const next = tui.acceptSuggestion(text, suggestion)
    assert.equal(next, '看看 🚀\n/help ')
  })

  it('accepts an @file reference after a CJK prefix', () => {
    const text = '请看 @sr'
    const cursorString = tui.codePointOffsetToStringIndex(text, Array.from(text).length)
    const trigger = { start: cursorString - 3, end: cursorString, query: 'sr' }
    const suggestion = {
      visible: true,
      type: 'file',
      items: [{ displayPath: 'src/index.mjs', name: 'index.mjs' }],
      selectedIndex: 0,
      trigger,
    }
    const next = tui.acceptSuggestion(text, suggestion)
    assert.equal(next, '请看 @src/index.mjs')
  })
})
