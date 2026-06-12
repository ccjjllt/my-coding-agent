import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('MemoryStore FTS5', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'fts-test-'))
    store = new MemoryStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates memory and indexes in FTS', () => {
    const id = store.create({
      category: 'fact',
      content: 'Uses PostgreSQL database on port 5433',
      projectHash: 'abc123',
      sessionId: 'sess-1',
    })
    
    const results = store.ftsSearch('PostgreSQL')
    assert.ok(results.length >= 1)
    assert.ok(results.some(r => r.content.includes('PostgreSQL')))
  })

  it('FTS search supports category filter', () => {
    store.create({ category: 'preference', content: 'Prefers tabs', projectHash: null, sessionId: 's1' })
    store.create({ category: 'fact', content: 'Uses spaces', projectHash: null, sessionId: 's1' })
    
    const results = store.ftsSearch('tabs', { category: 'preference' })
    assert.ok(results.every(r => r.category === 'preference'))
  })

  it('FTS search supports scope filter', () => {
    store.create({ category: 'fact', content: 'Project memory', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Global memory', projectHash: null, sessionId: 's1' })
    
    const results = store.ftsSearch('memory', { projectHash: 'proj1' })
    assert.ok(results.every(r => r.projectHash === 'proj1'))
  })

  it('reconcileSync indexes existing memories', () => {
    store.create({ category: 'fact', content: 'Test reconcile', projectHash: 'test', sessionId: 's1' })
    
    const stats = store.reconcileSync()
    assert.ok(stats.indexed >= 1)
  })
})
