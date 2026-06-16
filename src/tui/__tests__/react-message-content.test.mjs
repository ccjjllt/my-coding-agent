import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.sliceDisplayLines === 'function'
} catch {
  distOk = false
}

describe('React TUI message content helpers', { skip: !distOk }, () => {
  it('normalizes mixed newline input before display slicing', () => {
    assert.deepEqual(tui.splitDisplayLines('a\r\nb\rc'), ['a', 'b', 'c'])
  })

  it('keeps short content unchanged', () => {
    const sliced = tui.sliceDisplayLines(['a', 'b'], 3)

    assert.deepEqual(sliced.lines, ['a', 'b'])
    assert.equal(sliced.omitted, 0)
    assert.equal(sliced.total, 2)
    assert.equal(sliced.limit, 3)
  })

  it('reserves one display row for the omitted-lines marker', () => {
    const sliced = tui.sliceDisplayLines(['a', 'b', 'c', 'd', 'e'], 3)

    assert.deepEqual(sliced.lines, ['a', 'b'])
    assert.equal(sliced.omitted, 3)
    assert.equal(tui.formatOmittedLines(sliced.omitted), '... 3 more line(s) omitted in TUI view')
    assert.equal(sliced.lines.length + 1, sliced.limit)
  })

  it('can keep the newest lines for live streaming content', () => {
    const sliced = tui.sliceDisplayLines(['a', 'b', 'c', 'd', 'e'], 3, { mode: 'tail' })

    assert.deepEqual(sliced.lines, ['d', 'e'])
    assert.equal(sliced.omitted, 3)
    assert.equal(tui.formatOmittedLines(sliced.omitted, 'before'), '... 3 earlier line(s) omitted in TUI view')
    assert.equal(sliced.lines.length + 1, sliced.limit)
  })

  it('handles tiny limits without rendering extra content rows', () => {
    const sliced = tui.sliceDisplayLines(['a', 'b', 'c'], 0)

    assert.deepEqual(sliced.lines, [])
    assert.equal(sliced.omitted, 3)
    assert.equal(sliced.limit, 1)
  })
})
