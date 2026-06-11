import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('MemoryStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'memory-test-'))
    store = new MemoryStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates and retrieves a memory', () => {
    const id = store.create({
      category: 'fact',
      content: 'The API uses REST',
      projectHash: 'abc123',
      sessionId: 'sess-1',
    })
    const mem = store.get(id)
    assert.equal(mem.content, 'The API uses REST')
    assert.equal(mem.category, 'fact')
    assert.equal(mem.projectHash, 'abc123')
  })

  it('searches memories by content', () => {
    store.create({ category: 'fact', content: 'Uses PostgreSQL database', projectHash: 'abc123', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Uses Redis for caching', projectHash: 'abc123', sessionId: 's1' })
    const results = store.search('PostgreSQL')
    assert.ok(results.length >= 1)
    assert.ok(results.some(m => m.content.includes('PostgreSQL')))
  })

  it('filters by category', () => {
    store.create({ category: 'preference', content: 'Prefers tabs', projectHash: null, sessionId: 's1' })
    store.create({ category: 'fact', content: 'Uses spaces', projectHash: null, sessionId: 's1' })
    const prefs = store.search('tabs', { category: 'preference' })
    assert.ok(prefs.every(m => m.category === 'preference'))
  })

  it('gets all memories for a project', () => {
    store.create({ category: 'fact', content: 'Project fact 1', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Project fact 2', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Other project fact', projectHash: 'proj2', sessionId: 's1' })
    const mems = store.getByProject('proj1')
    assert.ok(mems.every(m => m.projectHash === 'proj1'))
  })

  it('gets global memories (projectHash is null)', () => {
    store.create({ category: 'preference', content: 'Global pref', projectHash: null, sessionId: 's1' })
    const globals = store.getGlobal()
    assert.ok(globals.some(m => m.content === 'Global pref'))
  })

  it('updates access tracking', () => {
    const id = store.create({ category: 'fact', content: 'Track me', projectHash: null, sessionId: 's1' })
    store.recordAccess(id)
    store.recordAccess(id)
    const mem = store.get(id)
    assert.equal(mem.accessCount, 2)
    assert.ok(mem.lastAccessed)
  })

  it('deletes a memory', () => {
    const id = store.create({ category: 'fact', content: 'Delete me', projectHash: null, sessionId: 's1' })
    store.delete(id)
    assert.equal(store.get(id), null)
  })
})
