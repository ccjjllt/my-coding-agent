import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { GlobalState, getGlobalState } from './State.mjs'

describe('GlobalState', () => {
  it('sets and gets flat and dotted keys', () => {
    const s = new GlobalState()
    s.set('flat', 1)
    assert.equal(s.get('flat'), 1)
    s.set('a.b.c', 2)
    assert.equal(s.get('a.b.c'), 2)
    assert.equal(s.get('a.b').c, 2)
  })

  it('get returns defaultValue for missing keys', () => {
    const s = new GlobalState()
    assert.equal(s.get('missing', 'def'), 'def')
    assert.equal(s.get('a.b.c', null), null)
  })

  it('has reports key existence', () => {
    const s = new GlobalState()
    s.set('x', 1)
    assert.equal(s.has('x'), true)
    assert.equal(s.has('y'), false)
  })

  it('emits change events only when value differs', () => {
    const s = new GlobalState()
    const changes = []
    s.on('change', (e) => changes.push({ type: 'any', ...e }))
    s.on('change:k', (e) => changes.push({ type: 'k', ...e }))
    s.set('k', 1)   // any + k = 2 entries
    s.set('k', 1)   // 相同值不触发
    s.set('k', 2)   // any + k = 2 entries
    assert.equal(changes.length, 4)
    // 第一条：通用 change，value 1
    assert.equal(changes[0].type, 'any')
    assert.equal(changes[0].value, 1)
    assert.equal(changes[0].old, undefined)
    // 第三条：通用 change，value 2，old 1
    assert.equal(changes[2].value, 2)
    assert.equal(changes[2].old, 1)
  })

  it('records history with old/new values', () => {
    const s = new GlobalState()
    s.set('h', 'a')
    s.set('h', 'b')
    const hist = s.getHistory()
    assert.equal(hist.length, 2)
    assert.equal(hist[0].value, 'a')
    assert.equal(hist[1].old, 'a')
    assert.equal(hist[1].value, 'b')
  })

  it('delete removes keys and emits', () => {
    const s = new GlobalState()
    s.set('d', 1)
    let deleted = null
    s.on('delete', (e) => deleted = e)
    s.delete('d')
    assert.equal(s.has('d'), false)
    assert.deepEqual(deleted, { key: 'd', old: 1 })
  })

  it('delete on a dotted nested key removes only the leaf', () => {
    const s = new GlobalState()
    s.set('x.y', 1)
    s.set('x.z', 2)
    s.delete('x.y')
    assert.equal(s.has('x.y'), false)
    assert.equal(s.get('x.z'), 2)
  })

  it('reset clears all state and emits reset', () => {
    const s = new GlobalState()
    s.set('a', 1)
    let reset = false
    s.on('reset', () => reset = true)
    s.reset()
    assert.equal(s.has('a'), false)
    assert.equal(reset, true)
  })

  it('getAll returns a shallow copy', () => {
    const s = new GlobalState()
    s.set('a', 1)
    const all = s.getAll()
    all.a = 999
    assert.equal(s.get('a'), 1, 'mutating getAll result must not affect state')
  })

  it('getGlobalState returns a shared singleton', () => {
    assert.equal(getGlobalState(), getGlobalState())
  })
})
