import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DistillManager } from '../DistillManager.mjs'

describe('Distill System Integration', () => {
  it('has run and status methods', () => {
    const manager = new DistillManager()
    assert.equal(typeof manager.run, 'function')
    assert.equal(typeof manager.getStatus, 'function')
  })
})
