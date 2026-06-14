import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventBus, getEventBus } from './EventBus.mjs'

describe('EventBus', () => {
  it('publish dispatches to subscribers and returns a log entry', () => {
    const bus = new EventBus()
    const received = []
    bus.subscribe('foo', (data) => received.push(data))
    const entry = bus.publish('foo', { a: 1 })
    assert.equal(received.length, 1)
    assert.deepEqual(received[0], { a: 1 })
    assert.equal(entry.event, 'foo')
    assert.deepEqual(entry.data, { a: 1 })
    assert.ok(entry.timestamp > 0)
  })

  it('subscribe returns an unsubscribe function', () => {
    const bus = new EventBus()
    let calls = 0
    const off = bus.subscribe('e', () => calls++)
    bus.publish('e', null)
    off()
    bus.publish('e', null)
    assert.equal(calls, 1, 'handler must not fire after unsubscribe')
  })

  it('subscribeOnce fires only once', () => {
    const bus = new EventBus()
    let calls = 0
    bus.subscribeOnce('once', () => calls++)
    bus.publish('once', null)
    bus.publish('once', null)
    assert.equal(calls, 1)
  })

  it('keeps an event log capped at maxLogSize', () => {
    const bus = new EventBus()
    for (let i = 0; i < 1100; i++) bus.publish('e', i)
    const log = bus.getEventLog()
    assert.ok(log.length <= 1000, 'log must be capped at 1000')
    // 最旧的被丢弃，最新的是 1099
    assert.equal(log[log.length - 1].data, 1099)
  })

  it('getEventLog filters by event name', () => {
    const bus = new EventBus()
    bus.publish('a', 1)
    bus.publish('b', 2)
    bus.publish('a', 3)
    assert.equal(bus.getEventLog('a').length, 2)
    assert.equal(bus.getEventLog('b').length, 1)
  })

  it('clearLog empties the log', () => {
    const bus = new EventBus()
    bus.publish('x', 1)
    bus.clearLog()
    assert.equal(bus.getEventLog().length, 0)
  })

  it('getListenerCount reports active listeners', () => {
    const bus = new EventBus()
    bus.subscribe('e', () => {})
    bus.subscribe('e', () => {})
    assert.equal(bus.getListenerCount('e'), 2)
  })

  it('getEventBus returns a shared singleton', () => {
    const a = getEventBus()
    const b = getEventBus()
    assert.equal(a, b)
    assert.ok(a instanceof EventBus)
  })
})
