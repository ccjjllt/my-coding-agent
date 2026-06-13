import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { ActorStore } from '../ActorStore.mjs'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import Database from 'better-sqlite3'

describe('ActorStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'actor-store-test-'))
    store = new ActorStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('registers an actor', () => {
    const actor = store.register({
      sessionId: 'ses_1',
      actorId: 'explore-1',
      mode: 'subagent',
      agent: 'Explore',
      description: 'Search codebase',
      contextMode: 'full',
      background: true,
      lifecycle: 'ephemeral',
    })

    assert.equal(actor.status, 'pending')
    assert.equal(actor.agent, 'Explore')
  })

  it('persists and restores structured tool metadata', () => {
    const actor = store.register({
      sessionId: 'ses_tools',
      actorId: 'explore-tools',
      mode: 'subagent',
      agent: 'Explore',
      tools: [{ name: 'FileRead' }, { name: 'Grep' }],
    })

    assert.deepEqual(actor.tools, [{ name: 'FileRead' }, { name: 'Grep' }])
  })

  it('reports corrupt actor tool JSON with actor, session, and database path', () => {
    store.register({
      sessionId: 'ses_bad_tools',
      actorId: 'explore-bad-tools',
      mode: 'subagent',
      agent: 'Explore',
      tools: ['FileRead'],
    })
    store.updateStatus('ses_bad_tools', 'explore-bad-tools', 'completed')
    store.db.prepare('UPDATE actors SET tools = ? WHERE session_id = ? AND actor_id = ?')
      .run('{bad json', 'ses_bad_tools', 'explore-bad-tools')

    assert.throws(
      () => store.get('ses_bad_tools', 'explore-bad-tools'),
      /Failed to parse actors\.tools JSON for actor explore-bad-tools in session ses_bad_tools at .*test\.db/
    )
  })

  it('updates actor status', () => {
    store.updateStatus('ses_1', 'explore-1', 'running')
    const actor = store.get('ses_1', 'explore-1')
    assert.equal(actor.status, 'running')
  })

  it('lists actors by session', () => {
    const actors = store.listBySession('ses_1')
    assert.ok(actors.length >= 1)
  })

  it('lists active actors', () => {
    const actors = store.listActive()
    assert.ok(actors.length >= 1)
  })

  it('marks orphaned actors', () => {
    const count = store.recoverOrphans()
    assert.ok(count >= 0)
    const actor = store.get('ses_1', 'explore-1')
    assert.equal(actor.status, 'failed')
    assert.equal(actor.result, 'recovered orphaned actor after restart')
  })

  it('migrates legacy actor tables and restores primary key constraints', () => {
    const dir = mkdtempSync(join(tmpdir(), 'legacy-actor-store-'))
    const dbPath = join(dir, 'legacy.db')
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE actors (
        session_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        agent TEXT,
        description TEXT
      );
      INSERT INTO actors (session_id, actor_id, mode, agent, description)
        VALUES ('legacy-session', 'legacy-actor', 'subagent', 'Explore', 'old actor');
    `)
    legacy.close()

    const migrated = new ActorStore(dbPath)
    try {
      const actor = migrated.get('legacy-session', 'legacy-actor')
      const columns = new Map(migrated.db.prepare('PRAGMA table_info(actors)').all().map(row => [row.name, row]))
      const primaryKey = [...columns.values()].filter(row => row.pk > 0).sort((a, b) => a.pk - b.pk).map(row => row.name)

      assert.equal(actor.agent, 'Explore')
      assert.equal(actor.status, 'pending')
      assert.equal(actor.contextMode, 'none')
      assert.equal(actor.background, false)
      assert.equal(actor.turnCount, 0)
      assert.deepEqual(primaryKey, ['session_id', 'actor_id'])
      assert.equal(columns.get('status').notnull, 1)
      assert.equal(columns.get('mode').notnull, 1)
      assert.throws(
        () => migrated.register({ sessionId: 'legacy-session', actorId: 'legacy-actor', mode: 'subagent' }),
        /UNIQUE constraint failed: actors\.session_id, actors\.actor_id/
      )

      const fresh = migrated.register({
        sessionId: 'legacy-session',
        actorId: 'new-actor',
        mode: 'background',
        background: true,
        tools: [{ name: 'Grep' }],
      })
      assert.equal(fresh.background, true)
      assert.deepEqual(fresh.tools, [{ name: 'Grep' }])
    } finally {
      migrated.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('creates missing database parent directories and reports directory creation failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'actor-store-dir-boundary-'))
    try {
      const nestedDb = join(dir, 'nested', 'actors.db')
      const nested = new ActorStore(nestedDb)
      try {
        assert.equal(existsSync(nestedDb), true)
      } finally {
        nested.close()
      }

      const fileParent = join(dir, 'not-a-directory')
      writeFileSync(fileParent, 'occupied')
      assert.throws(
        () => new ActorStore(join(fileParent, 'actors.db')),
        /Failed to create ActorStore database directory/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('allows repeated close calls', () => {
    const dir = mkdtempSync(join(tmpdir(), 'actor-store-close-'))
    const disposable = new ActorStore(join(dir, 'actors.db'))
    try {
      disposable.close()
      disposable.close()
      assert.equal(disposable.db, null)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
