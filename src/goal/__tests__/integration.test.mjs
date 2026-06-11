import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { GoalManager } from '../GoalManager.mjs'
import { JudgeSystem } from '../JudgeSystem.mjs'

describe('Goal System Integration', () => {
  it('full goal lifecycle', async () => {
    const manager = new GoalManager()
    
    manager.set('ses_1', 'All tests pass')
    const goal = manager.get('ses_1')
    assert.equal(goal.condition, 'All tests pass')

    const count = manager.bumpReact('ses_1')
    assert.equal(count, 1)

    const mockLlm = {
      generate: async () => ({ ok: true, reason: 'Tests passed' }),
    }
    const judge = new JudgeSystem(mockLlm)
    const verdict = await judge.evaluate({
      condition: goal.condition,
      transcript: [{ role: 'assistant', content: 'All 10 tests pass' }],
    })
    assert.equal(verdict.ok, true)

    manager.clear('ses_1')
    assert.equal(manager.get('ses_1'), undefined)
  })
})
