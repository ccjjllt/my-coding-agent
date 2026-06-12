import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DreamManager } from '../DreamManager.mjs'

describe('Dream System Integration', () => {
  it('exports run/getStatus/close', () => {
    const m = new DreamManager()
    assert.equal(typeof m.run, 'function')
    assert.equal(typeof m.getStatus, 'function')
    assert.equal(typeof m.close, 'function')
  })
})
