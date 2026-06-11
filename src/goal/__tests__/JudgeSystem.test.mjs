import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { JudgeSystem } from '../JudgeSystem.mjs'

describe('JudgeSystem', () => {
  let judge

  beforeEach(() => {
    const mockLlm = {
      generate: async (prompt) => ({
        ok: true,
        reason: 'All tests passed as shown in output',
      }),
    }
    judge = new JudgeSystem(mockLlm)
  })

  it('evaluates condition against transcript', async () => {
    const verdict = await judge.evaluate({
      condition: 'All tests pass',
      transcript: [
        { role: 'user', content: 'Run tests' },
        { role: 'assistant', content: 'Tests passed: 10/10' },
      ],
    })
    
    assert.equal(verdict.ok, true)
    assert.ok(verdict.reason)
  })

  it('returns impossible when condition cannot be met', async () => {
    const mockLlm = {
      generate: async (prompt) => ({
        ok: false,
        impossible: true,
        reason: 'Condition is self-contradictory',
      }),
    }
    const judge = new JudgeSystem(mockLlm)
    
    const verdict = await judge.evaluate({
      condition: 'Make 2+2=5',
      transcript: [],
    })
    
    assert.equal(verdict.ok, false)
    assert.equal(verdict.impossible, true)
  })
})
