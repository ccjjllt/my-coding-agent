import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.getVisibleTimelineItems === 'function'
} catch {
  distOk = false
}

function message(id, content = `message ${id}`) {
  return {
    id,
    role: id % 2 ? 'user' : 'assistant',
    kind: 'text',
    content,
    timestamp: id,
  }
}

describe('React TUI message window helpers', { skip: !distOk }, () => {
  it('shows the newest timeline items when scroll offset is zero', () => {
    const items = tui.buildTimelineItems(
      Array.from({ length: 8 }, (_, i) => message(i + 1)),
      'thinking',
      'streaming',
    )
    const page = tui.getVisibleTimelineItems(items, 0, 4)

    assert.equal(page.total, 10)
    assert.equal(page.start, 6)
    assert.equal(page.end, 10)
    assert.equal(page.hasPrevious, true)
    assert.equal(page.hasNext, false)
    assert.deepEqual(page.items.map(item => item.key), [
      'message:7',
      'message:8',
      'live:thinking',
      'live:assistant',
    ])
  })

  it('scrolls back from the bottom and reports newer items', () => {
    const items = tui.buildTimelineItems(Array.from({ length: 8 }, (_, i) => message(i + 1)))
    const page = tui.getVisibleTimelineItems(items, 3, 4)

    assert.deepEqual(page.items.map(item => item.key), ['message:2', 'message:3', 'message:4', 'message:5'])
    assert.equal(page.hasPrevious, true)
    assert.equal(page.hasNext, true)
  })

  it('clamps message scroll offsets to valid ranges', () => {
    assert.equal(tui.clampMessageScroll(-1, 10, 4), 0)
    assert.equal(tui.clampMessageScroll(3, 10, 4), 3)
    assert.equal(tui.clampMessageScroll(999, 10, 4), 6)
    assert.equal(tui.clampMessageScroll(999, 3, 8), 0)
  })
})
