import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let tui
let distOk = false
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.buildTimelineItems === 'function'
} catch {
  distOk = false
}

function msg(id, kind, content = `Tool${id} stdout line`) {
  return { id, role: 'system', content, kind, timestamp: id }
}

describe('React TUI tool grouping (O8)', { skip: !distOk }, () => {
  it('folds 3+ adjacent tool messages into a tool-group item', () => {
    const messages = [
      { id: 1, role: 'user', content: 'hi', kind: 'text', timestamp: 1 },
      msg(2, 'tool'),
      msg(3, 'tool'),
      msg(4, 'tool'),
      { id: 5, role: 'assistant', content: 'done', kind: 'text', timestamp: 5 },
    ]
    const items = tui.buildTimelineItems(messages, '', '', { groupTools: true, groupToolThreshold: 3 })
    const types = items.map((it) => it.type)
    assert.deepEqual(types, ['message', 'tool-group', 'message'])
    assert.equal(items[1].messages.length, 3)
  })

  it('keeps small runs un-grouped when below threshold', () => {
    const messages = [
      msg(1, 'tool'),
      msg(2, 'tool'),
    ]
    const items = tui.buildTimelineItems(messages, '', '', { groupTools: true, groupToolThreshold: 3 })
    assert.deepEqual(items.map((it) => it.type), ['message', 'message'])
  })

  it('disables grouping entirely when groupTools=false', () => {
    const messages = [msg(1, 'tool'), msg(2, 'tool'), msg(3, 'tool')]
    const items = tui.buildTimelineItems(messages, '', '', { groupTools: false })
    assert.deepEqual(items.map((it) => it.type), ['message', 'message', 'message'])
  })
})
