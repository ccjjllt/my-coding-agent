import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { estimateTokens, estimateBatch } from '../TokenEstimator.mjs'

describe('TokenEstimator', () => {
  it('estimates tokens for empty string', () => {
    assert.equal(estimateTokens(''), 0)
  })

  it('estimates tokens for simple text', () => {
    // 16 chars / 4 = 4 tokens
    assert.equal(estimateTokens('Hello, World!'), 3)
  })

  it('estimates tokens for longer text', () => {
    const text = 'a'.repeat(100)
    assert.equal(estimateTokens(text), 25)
  })

  it('estimateBatch sums multiple texts', () => {
    const texts = ['Hello', 'World', 'Test']
    const total = estimateBatch(texts)
    assert.ok(total > 0)
  })
})
