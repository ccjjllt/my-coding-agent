import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DistillManager } from '../DistillManager.mjs'

describe('DistillManager', () => {
  let manager

  beforeEach(() => {
    manager = new DistillManager()
  })

  it('has run method', () => {
    assert.equal(typeof manager.run, 'function')
  })

  it('has getStatus method', () => {
    const status = manager.getStatus()
    assert.ok(status)
    assert.equal(status.running, false)
  })

  it('runs successfully', async () => {
    const result = await manager.run('/test')
    assert.equal(result.success, true)
  })
})