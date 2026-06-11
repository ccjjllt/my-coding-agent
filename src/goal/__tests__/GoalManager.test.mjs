import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { GoalManager } from '../GoalManager.mjs'

describe('GoalManager', () => {
  let manager

  beforeEach(() => {
    manager = new GoalManager()
  })

  it('sets a goal', () => {
    manager.set('ses_1', 'All tests pass')
    const goal = manager.get('ses_1')
    assert.equal(goal.condition, 'All tests pass')
    assert.equal(goal.react, 0)
  })

  it('gets a goal', () => {
    manager.set('ses_1', 'Build complete')
    const goal = manager.get('ses_1')
    assert.ok(goal)
    assert.equal(goal.condition, 'Build complete')
  })

  it('clears a goal', () => {
    manager.set('ses_1', 'Test goal')
    manager.clear('ses_1')
    const goal = manager.get('ses_1')
    assert.equal(goal, undefined)
  })

  it('bumps react counter', () => {
    manager.set('ses_1', 'Test')
    const count1 = manager.bumpReact('ses_1')
    const count2 = manager.bumpReact('ses_1')
    assert.equal(count1, 1)
    assert.equal(count2, 2)
  })

  it('returns 0 for non-existent goal', () => {
    const count = manager.bumpReact('ses_nonexistent')
    assert.equal(count, 0)
  })
})
