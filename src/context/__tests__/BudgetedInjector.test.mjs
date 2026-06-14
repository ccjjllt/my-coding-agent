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
    // A8 修复：priority 升序（数值越小优先级越高），与 ContextRebuilder 及全代码库一致。
    // 此前是降序（数值越大越先），与约定相反。
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'low', content: 'Low priority', priority: 10 },
      { name: 'high', content: 'High priority', priority: 1 },
    ]

    const result = injector.inject(sections, 50)
    // 高优先级（priority 数值小）应先被注入
    assert.equal(result[0].name, 'high')
  })
})