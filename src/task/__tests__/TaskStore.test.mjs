import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskStore } from '../TaskStore.mjs'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import Database from 'better-sqlite3'

describe('TaskStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-store-test-'))
    store = new TaskStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates a task', () => {
    const task = store.create({
      sessionId: 'ses_1',
      summary: 'Implement FTS5',
      parentId: null,
      owner: 'agent',
    })

    assert.equal(task.id, 'T1')
    assert.equal(task.status, 'open')
    assert.equal(task.summary, 'Implement FTS5')
  })

  it('creates child task', () => {
    const child = store.create({
      sessionId: 'ses_1',
      summary: 'Create FTS5 table',
      parentId: 'T1',
      owner: 'agent',
    })

    assert.equal(child.id, 'T1.1')
    assert.equal(child.parentTaskId, 'T1')
  })

  it('lists tasks', () => {
    const tasks = store.list({ sessionId: 'ses_1' })
    assert.ok(tasks.length >= 2)
  })

  it('gets task by id', () => {
    const task = store.get({ sessionId: 'ses_1', id: 'T1' })
    assert.ok(task)
    assert.equal(task.summary, 'Implement FTS5')
  })

  it('updates task status', () => {
    store.start({ sessionId: 'ses_1', id: 'T1', owner: 'agent' })
    const task = store.get({ sessionId: 'ses_1', id: 'T1' })
    assert.equal(task.status, 'in_progress')
  })

  it('records events', () => {
    const events = store.events({ sessionId: 'ses_1', taskId: 'T1' })
    assert.ok(events.length >= 1)
    assert.equal(events[0].kind, 'created')
  })

  it('migrates legacy task tables and restores durable task/event constraints', () => {
    const dir = mkdtempSync(join(tmpdir(), 'legacy-task-store-'))
    const dbPath = join(dir, 'legacy.db')
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE tasks (
        id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        summary TEXT NOT NULL
      );
      CREATE TABLE task_events (
        session_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL
      );
      INSERT INTO tasks (id, session_id, summary)
        VALUES ('T1', 'legacy-session', 'old parent task');
      INSERT INTO task_events (session_id, task_id, kind)
        VALUES ('legacy-session', 'T1', 'created');
    `)
    legacy.close()

    const migrated = new TaskStore(dbPath)
    try {
      const task = migrated.get({ sessionId: 'legacy-session', id: 'T1' })
      const events = migrated.events({ sessionId: 'legacy-session', taskId: 'T1' })
      const taskColumns = new Map(migrated.db.prepare('PRAGMA table_info(tasks)').all().map(row => [row.name, row]))
      const eventColumns = new Map(migrated.db.prepare('PRAGMA table_info(task_events)').all().map(row => [row.name, row]))
      const taskPrimaryKey = [...taskColumns.values()].filter(row => row.pk > 0).sort((a, b) => a.pk - b.pk).map(row => row.name)

      assert.equal(task.summary, 'old parent task')
      assert.equal(task.status, 'open')
      assert.equal(task.parentTaskId, null)
      assert.ok(task.createdAt)
      assert.deepEqual(taskPrimaryKey, ['id', 'session_id'])
      assert.equal(taskColumns.get('status').notnull, 1)
      assert.equal(taskColumns.get('summary').notnull, 1)
      assert.equal(eventColumns.get('id').pk, 1)
      assert.equal(eventColumns.get('session_id').notnull, 1)
      assert.equal(events.length, 1)
      assert.equal(events[0].kind, 'created')
      assert.ok(events[0].id)
      assert.ok(events[0].createdAt)
      assert.throws(
        () => migrated.db.prepare(`
          INSERT INTO tasks (id, session_id, summary) VALUES ('T1', 'legacy-session', 'duplicate')
        `).run(),
        /UNIQUE constraint failed: tasks\.id, tasks\.session_id/
      )

      const child = migrated.create({
        sessionId: 'legacy-session',
        parentId: 'T1',
        summary: 'new child task',
        owner: 'agent',
      })
      assert.equal(child.id, 'T1.1')
      assert.equal(child.parentTaskId, 'T1')
      assert.equal(child.owner, 'agent')
      assert.ok(migrated.events({ sessionId: 'legacy-session', taskId: 'T1.1' }).length >= 1)
    } finally {
      migrated.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('creates missing database parent directories and reports directory creation failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'task-store-dir-boundary-'))
    try {
      const nestedDb = join(dir, 'nested', 'tasks.db')
      const nested = new TaskStore(nestedDb)
      try {
        assert.equal(existsSync(nestedDb), true)
      } finally {
        nested.close()
      }

      const fileParent = join(dir, 'not-a-directory')
      writeFileSync(fileParent, 'occupied')
      assert.throws(
        () => new TaskStore(join(fileParent, 'tasks.db')),
        /Failed to create TaskStore database directory/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('allows repeated close calls', () => {
    const dir = mkdtempSync(join(tmpdir(), 'task-store-close-'))
    const disposable = new TaskStore(join(dir, 'tasks.db'))
    try {
      disposable.close()
      disposable.close()
      assert.equal(disposable.db, null)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
