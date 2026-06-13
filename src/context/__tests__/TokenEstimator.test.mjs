import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { estimateTokens as sharedEstimateTokens } from '../../query/tokenCounter.mjs'
import { estimateTokens, estimateBatch, truncateToEstimatedTokens } from '../TokenEstimator.mjs'

describe('TokenEstimator', () => {
  it('estimates tokens for empty string', () => {
    assert.equal(estimateTokens(''), 0)
  })

  it('estimates tokens for simple text', () => {
    assert.equal(estimateTokens('Hello, World!'), sharedEstimateTokens('Hello, World!'))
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

  it('uses the shared estimator for mixed English and CJK text', () => {
    const text = 'Design memory compaction, 然后固化为 Dream memory.'
    assert.equal(estimateTokens(text), sharedEstimateTokens(text))
  })

  it('truncates text within an estimated token budget', () => {
    const suffix = '\n[truncated]'
    const output = truncateToEstimatedTokens('a'.repeat(1000), 50, suffix)

    assert.ok(output.endsWith(suffix))
    assert.ok(estimateTokens(output) <= 50)
  })
})
