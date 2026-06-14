import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { estimateTokens } from '../TokenEstimator.mjs'
import { getPressureLevel, getUsableTokens, isOverflow } from '../OverflowDetector.mjs'
import { readBudgeted } from '../BudgetedReader.mjs'
import { ContextRebuilder } from '../ContextRebuilder.mjs'
import { BudgetedInjector } from '../BudgetedInjector.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Smart Context Integration', () => {
  let tempDir

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'context-integration-'))
    
    const memoryDir = join(tempDir, '.chovy', 'memory', 'sessions', 'ses_1')
    await mkdir(memoryDir, { recursive: true })
    await writeFile(join(memoryDir, 'checkpoint.md'), '# Checkpoint\n\n## Active Intent\nBuilding context system', 'utf-8')
    await writeFile(join(memoryDir, 'notes.md'), '## [2026-06-11]\nNote about context management', 'utf-8')
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full context management flow', async () => {
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }

    // 1. Token estimation
    const tokens = estimateTokens('Hello World')
    assert.ok(tokens > 0)

    // 2. Overflow detection
    const usable = getUsableTokens(model)
    assert.ok(usable > 0)
    const pressure = getPressureLevel(tokens, model)
    assert.ok(pressure >= 0)
    assert.ok(pressure <= 3)
    assert.equal(isOverflow(tokens, model), false)

    // 3. Budgeted reading
    const checkpointPath = join(tempDir, '.chovy', 'memory', 'sessions', 'ses_1', 'checkpoint.md')
    const readResult = await readBudgeted(checkpointPath, 1000)
    assert.ok(readResult)
    assert.ok(readResult.text.includes('Building context system'))
    assert.equal(readResult.truncated, false)

    // 4. Context rebuild
    const rebuilder = new ContextRebuilder(join(tempDir, '.chovy', 'memory'))
    const context = await rebuilder.rebuild('ses_1', model, ['Recent message'])
    assert.ok(context.length > 0)
    assert.ok(context.includes('Building context system'))

    // 5. Budgeted injection
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'checkpoint', content: context, priority: 5 },
    ]
    const injected = injector.inject(sections, 5000)
    assert.ok(injected.length > 0)
    assert.ok(injected[0].content.length > 0)
  })

  it('handles overflow pressure through the pipeline', async () => {
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }

    // Simulate high token usage
    const highTokens = Math.floor(getUsableTokens(model) * 0.9)
    const pressure = getPressureLevel(highTokens, model)
    assert.equal(pressure, 3)
    assert.equal(isOverflow(highTokens, model), true)

    // BudgetedReader should handle truncation with small budget
    const checkpointPath = join(tempDir, '.chovy', 'memory', 'sessions', 'ses_1', 'checkpoint.md')
    const smallBudget = await readBudgeted(checkpointPath, 5)
    assert.ok(smallBudget)
    assert.ok(smallBudget.truncated)
  })

  it('injector respects priority under tight budget', () => {
    // A8：priority 升序（数值越小优先级越高），与 ContextRebuilder 一致。
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'low', content: 'Low priority content here', priority: 10 },
      { name: 'high', content: 'High priority content here', priority: 1 },
    ]

    // Tight budget - only room for one section
    const injected = injector.inject(sections, 5)
    assert.ok(injected.length > 0)
    assert.equal(injected[0].name, 'high')
  })

  it('rebuilder handles missing session gracefully', async () => {
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }
    const rebuilder = new ContextRebuilder(join(tempDir, '.chovy', 'memory'))
    const context = await rebuilder.rebuild('ses_nonexistent', model)
    assert.equal(typeof context, 'string')
    assert.equal(context, '')
  })
})
