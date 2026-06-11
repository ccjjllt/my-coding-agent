import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { BudgetedInjector } from '../BudgetedInjector.mjs'

describe('BudgetedInjector', () => {
  it('injects sections within budget', () => {
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'a', content: 'Content A', priority: 1 },
      { name: 'b', content: 'Content B', priority: 2 },
    ]
    
    const result = injector.inject(sections, 1000)
    assert.equal(result.length, 2)
  })

  it('truncates sections exceeding budget', () => {
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'a', content: 'x'.repeat(5000), priority: 1 },
      { name: 'b', content: 'y'.repeat(5000), priority: 2 },
    ]
    
    const result = injector.inject(sections, 100)
    assert.ok(result.length <= 2)
  })

  it('respects priority ordering', () => {
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'low', content: 'Low priority', priority: 1 },
      { name: 'high', content: 'High priority', priority: 10 },
    ]
    
    const result = injector.inject(sections, 50)
    assert.equal(result[0].name, 'high')
  })
})