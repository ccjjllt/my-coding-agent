import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import Database from 'better-sqlite3'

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

  it('migrates legacy memory tables and rebuilds FTS for existing memories', () => {
    const dir = mkdtempSync(join(tmpdir(), 'legacy-memory-store-'))
    const dbPath = join(dir, 'legacy.db')
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE memories (
        id INTEGER,
        category TEXT,
        content TEXT
      );
      INSERT INTO memories (id, category, content)
        VALUES (7, 'fact', 'Legacy memory mentions vector search');
    `)
    legacy.close()

    const migrated = new MemoryStore(dbPath)
    try {
      const memory = migrated.get(7)
      const likeResults = migrated.search('vector')
      const ftsResults = migrated.ftsSearch('vector')
      const columns = new Map(migrated.db.prepare('PRAGMA table_info(memories)').all().map(row => [row.name, row]))

      assert.equal(memory.content, 'Legacy memory mentions vector search')
      assert.equal(memory.projectHash, null)
      assert.equal(memory.sessionId, null)
      assert.equal(memory.accessCount, 0)
      assert.ok(memory.createdAt)
      assert.ok(likeResults.some(row => row.id === 7))
      assert.ok(ftsResults.some(row => row.id === 7))
      assert.equal(columns.get('id').pk, 1)
      assert.equal(columns.get('category').notnull, 1)
      assert.equal(columns.get('content').notnull, 1)
      assert.throws(
        () => migrated.db.prepare(`INSERT INTO memories (category, content) VALUES (NULL, 'bad')`).run(),
        /NOT NULL constraint failed: memories\.category/
      )

      const freshId = migrated.create({
        category: 'fact',
        content: 'Fresh memory mentions embeddings',
        projectHash: 'project-1',
        sessionId: 'session-1',
      })
      assert.ok(migrated.ftsSearch('embeddings').some(row => row.id === freshId))
    } finally {
      migrated.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('creates missing database parent directories and reports directory creation failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'memory-store-dir-boundary-'))
    try {
      const nestedDb = join(dir, 'nested', 'memories.db')
      const nested = new MemoryStore(nestedDb)
      try {
        assert.equal(existsSync(nestedDb), true)
      } finally {
        nested.close()
      }

      const fileParent = join(dir, 'not-a-directory')
      writeFileSync(fileParent, 'occupied')
      assert.throws(
        () => new MemoryStore(join(fileParent, 'memories.db')),
        /Failed to create MemoryStore database directory/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
