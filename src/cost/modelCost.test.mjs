import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { calculateUSDCost, getModelCosts } from './modelCost.mjs'

describe('model cost prompt cache policy', () => {
  it('does not apply prompt-cache savings/pricing for domestic models', () => {
    const deepseek = getModelCosts('deepseek-chat')
    assert.equal(deepseek.promptCacheReadTokens, 0)
    assert.equal(deepseek.promptCacheWriteTokens, 0)

    const cost = calculateUSDCost('deepseek-chat', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheReadInputTokens: 1_000_000,
      cacheCreationInputTokens: 1_000_000,
    })

    assert.equal(Number(cost.toFixed(2)), 0.42)
  })
})
