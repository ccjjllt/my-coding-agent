import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { getUsableTokens, getPressureLevel, isOverflow } from '../OverflowDetector.mjs'

describe('OverflowDetector', () => {
  const model = { contextWindow: 120000, maxOutputTokens: 8192 }

  it('calculates usable tokens', () => {
    const usable = getUsableTokens(model)
    assert.equal(usable, 91808)
  })

  it('returns pressure level 0 for low usage', () => {
    assert.equal(getPressureLevel(10000, model), 0)
  })

  it('returns pressure level 1 for 60% usage', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.6)
    assert.equal(getPressureLevel(tokens, model), 1)
  })

  it('returns pressure level 2 for 75% usage', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.75)
    assert.equal(getPressureLevel(tokens, model), 2)
  })

  it('returns pressure level 3 for 90% usage', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.9)
    assert.equal(getPressureLevel(tokens, model), 3)
  })

  it('detects overflow', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.9)
    assert.equal(isOverflow(tokens, model), true)
  })
})
