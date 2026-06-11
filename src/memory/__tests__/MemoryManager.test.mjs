import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryManager } from '../MemoryManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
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
    const id = await manager.write({
      category: 'fact',
      content: 'Test fact',
      scope: 'project',
      projectPath: '/test/project',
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
    await manager.write({ category: 'fact', content: 'Uses TypeScript', scope: 'project', projectPath: '/proj' })
    const results = await manager.search('TypeScript')
    assert.ok(results.length >= 1)
  })

  it('loads memories for a project', async () => {
    await manager.write({ category: 'fact', content: 'Proj fact', scope: 'project', projectPath: '/my/proj' })
    const context = await manager.loadContext('/my/proj')
    assert.ok(typeof context === 'string')
    assert.ok(context.includes('Proj fact'))
  })

  it('creates markdown file on write', async () => {
    await manager.write({
      category: 'decision',
      content: 'Chose SQLite',
      scope: 'project',
      projectPath: '/md/test',
    })
    const { memoryDir } = await import('../projectHash.mjs')
    const mdPath = join(memoryDir('/md/test'), 'MEMORY.md')
    const { existsSync } = await import('fs')
    assert.ok(existsSync(mdPath))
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
    await manager.write({ category: 'fact', content: 'Low access', scope: 'project', projectPath: '/sort/proj' })
    await manager.write({ category: 'fact', content: 'High access', scope: 'project', projectPath: '/sort/proj' })

    const results = await manager.search('High access')
    const highId = results.find(r => r.content === 'High access').id
    manager.store.recordAccess(highId)
    manager.store.recordAccess(highId)
    manager.store.recordAccess(highId)

    const context = await manager.loadContext('/sort/proj')
    const highIdx = context.indexOf('High access')
    const lowIdx = context.indexOf('Low access')
    assert.ok(highIdx < lowIdx, 'Higher access count memory should appear first')
  })
})