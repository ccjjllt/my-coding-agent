import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryManager } from '../MemoryManager.mjs'
import { mkdtempSync, rmSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Memory Integration', () => {
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mem-integration-'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('write → search → load context flow', async () => {
    const projectPath = join(tempDir, 'test-project')
    const memDir = join(tempDir, '.claude', 'memory')
    mkdirSync(memDir, { recursive: true })

    const mgr1 = new MemoryManager(memDir)
    await mgr1.write({ category: 'fact', content: 'Uses TypeScript', scope: 'project', projectPath })
    await mgr1.write({ category: 'preference', content: 'Prefers functional style', scope: 'global' })
    await mgr1.write({ category: 'decision', content: 'Chose SQLite for memory', scope: 'project', projectPath })
    mgr1.close()

    const mgr2 = new MemoryManager(memDir)
    const results = await mgr2.search('TypeScript')
    assert.ok(results.some(m => m.content.includes('TypeScript')))

    const context = await mgr2.loadContext(projectPath)
    assert.ok(context.includes('Uses TypeScript'))
    assert.ok(context.includes('Prefers functional style'))
    assert.ok(context.includes('Chose SQLite'))
    mgr2.close()
  })
})
