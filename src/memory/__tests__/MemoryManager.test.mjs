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
})