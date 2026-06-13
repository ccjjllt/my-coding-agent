import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryManager } from '../MemoryManager.mjs'
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('MemoryManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'memmgr-test-'))
    manager = new MemoryManager(tempDir)
  })

  after(() => {
    manager.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('writes a memory to SQLite', async () => {
    const projectPath = join(tempDir, 'test-project')
    const id = await manager.write({
      category: 'fact',
      content: 'Test fact',
      scope: 'project',
      projectPath,
    })
    assert.ok(id > 0)
  })

  it('writes global memory', async () => {
    const id = await manager.write({
      category: 'preference',
      content: 'Prefers dark mode',
      scope: 'global',
    })
    assert.ok(id > 0)
  })

  it('searches memories', async () => {
    await manager.write({ category: 'fact', content: 'Uses TypeScript', scope: 'project', projectPath: join(tempDir, 'search-project') })
    const results = await manager.search('TypeScript')
    assert.ok(results.length >= 1)
  })

  it('loads memories for a project', async () => {
    const projectPath = join(tempDir, 'load-project')
    await manager.write({ category: 'fact', content: 'Proj fact', scope: 'project', projectPath })
    const context = await manager.loadContext(projectPath)
    assert.ok(typeof context === 'string')
    assert.ok(context.includes('Proj fact'))
  })

  it('creates markdown file on write', async () => {
    const projectPath = join(tempDir, 'md-test-project')
    await manager.write({
      category: 'decision',
      content: 'Chose SQLite',
      scope: 'project',
      projectPath,
    })
    const { memoryDir } = await import('../projectHash.mjs')
    const mdPath = join(projectPath, memoryDir(projectPath), 'MEMORY.md')
    assert.ok(existsSync(mdPath))
    assert.equal(existsSync(join(process.cwd(), memoryDir(projectPath), 'MEMORY.md')), false)
  })

  it('reads global MEMORY.md in loadContext', async () => {
    const { mkdirSync, writeFileSync } = await import('fs')
    const globalDir = join(tempDir, 'global')
    mkdirSync(globalDir, { recursive: true })
    writeFileSync(join(globalDir, 'MEMORY.md'), 'Global note from file')

    const context = await manager.loadContext(null)
    assert.ok(context.includes('Global note from file'))
  })

  it('sorts memories by access count in loadContext', async () => {
    const projectPath = join(tempDir, 'sort-project')
    await manager.write({ category: 'fact', content: 'Low access', scope: 'project', projectPath })
    await manager.write({ category: 'fact', content: 'High access', scope: 'project', projectPath })

    const results = await manager.search('High access')
    const highId = results.find(r => r.content === 'High access').id
    manager.store.recordAccess(highId)
    manager.store.recordAccess(highId)
    manager.store.recordAccess(highId)

    const context = await manager.loadContext(projectPath)
    const highIdx = context.indexOf('High access')
    const lowIdx = context.indexOf('Low access')
    assert.ok(highIdx < lowIdx, 'Higher access count memory should appear first')
  })

  it('keeps high-value categories ahead of ordinary facts when access counts match', async () => {
    const projectPath = join(tempDir, 'category-priority-project')
    await manager.write({ category: 'fact', content: 'CATEGORY-FACT ordinary detail', scope: 'project', projectPath })
    await manager.write({ category: 'decision', content: 'CATEGORY-DECISION important choice', scope: 'project', projectPath })

    const context = await manager.loadContext(projectPath)
    assert.ok(context.indexOf('CATEGORY-DECISION') < context.indexOf('CATEGORY-FACT'))
  })

  it('persists and reloads a large project memory set without losing critical entries', async () => {
    const soakDir = mkdtempSync(join(tmpdir(), 'memmgr-soak-'))
    const projectPath = join(soakDir, 'project')
    const memDir = join(soakDir, '.claude', 'memory')

    const writer = new MemoryManager(memDir)
    try {
      await writer.write({ category: 'decision', content: 'SOAK-CRITICAL choose WAL-backed SQLite persistence', scope: 'project', projectPath })
      await writer.write({ category: 'preference', content: 'SOAK-GLOBAL prefer concise release gates', scope: 'global' })
      for (let i = 0; i < 180; i++) {
        await writer.write({
          category: i % 2 === 0 ? 'fact' : 'note',
          content: `soak-memory-${String(i).padStart(3, '0')} ` + 'context '.repeat(24),
          scope: 'project',
          projectPath,
        })
      }
    } finally {
      writer.close()
    }

    const reader = new MemoryManager(memDir)
    try {
      const results = await reader.search('SOAK-CRITICAL')
      assert.equal(results.length, 1)
      assert.equal(results[0].content, 'SOAK-CRITICAL choose WAL-backed SQLite persistence')

      const context = await reader.loadContext(projectPath)
      assert.ok(context.includes('SOAK-CRITICAL'))
      assert.ok(context.includes('SOAK-GLOBAL'))
      assert.ok(context.length <= 8200, 'loadContext should stay close to its fixed token budget')
    } finally {
      reader.close()
      rmSync(soakDir, { recursive: true, force: true })
    }
  })
})
