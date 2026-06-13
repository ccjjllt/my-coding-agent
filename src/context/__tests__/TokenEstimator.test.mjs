import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { estimateTokens as sharedEstimateTokens, normalizeUsage, getTokenCountFromUsage } from '../../query/tokenCounter.mjs'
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

  it('normalizes provider usage across Anthropic and OpenAI-compatible shapes', () => {
    const anthropic = normalizeUsage({
      input_tokens: 100,
      output_tokens: 20,
      cache_read_input_tokens: 30,
      cache_creation_input_tokens: 40,
    })
    assert.deepEqual(anthropic, {
      inputTokens: 100,
      outputTokens: 20,
      cacheReadInputTokens: 30,
      cacheCreationInputTokens: 40,
    })
    assert.equal(getTokenCountFromUsage(anthropic), 190)

    assert.deepEqual(normalizeUsage({
      prompt_tokens: 11,
      completion_tokens: 7,
      prompt_tokens_details: { cached_tokens: 5 },
    }), {
      inputTokens: 11,
      outputTokens: 7,
      cacheReadInputTokens: 5,
      cacheCreationInputTokens: 0,
    })
  })
})
