import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DistillManager } from '../DistillManager.mjs'

describe('Distill System Integration', () => {
  it('exports run/getStatus/close', () => {
    const m = new DistillManager()
    assert.equal(typeof m.run, 'function')
    assert.equal(typeof m.getStatus, 'function')
    assert.equal(typeof m.close, 'function')
  })
})
