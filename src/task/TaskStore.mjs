import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { dirname } from 'path'

function columnNames(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name))
}

function tableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all()
}

function ensureDatabaseDir(dbPath) {
  const dir = dirname(dbPath)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (err) {
    throw new Error(`Failed to create TaskStore database directory at ${dir}: ${err.message}`, { cause: err })
  }
}

export class TaskStore {
  constructor(dbPath) {
    ensureDatabaseDir(dbPath)
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this._init()
  }

  _init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        parent_task_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        summary TEXT NOT NULL,
        owner TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id, session_id)
      )
    `)

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `)

    this._migrateSchema()
  }

  _migrateSchema() {
    const existingTasksBefore = columnNames(this.db, 'tasks')
    const existingEventsBefore = columnNames(this.db, 'task_events')

    this.db.transaction(() => {
      const taskColumns = [
        ['parent_task_id', 'TEXT'],
        ['status', "TEXT DEFAULT 'open'"],
        ['owner', 'TEXT'],
        ['created_at', 'DATETIME'],
        ['updated_at', 'DATETIME'],
      ]
      const existingTasks = columnNames(this.db, 'tasks')
      for (const [name, definition] of taskColumns) {
        if (!existingTasks.has(name)) {
          this.db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${definition}`)
          existingTasks.add(name)
        }
      }

      const eventColumns = [
        ['id', 'INTEGER'],
        ['detail', 'TEXT'],
        ['created_at', 'DATETIME'],
      ]
      const existingEvents = columnNames(this.db, 'task_events')
      for (const [name, definition] of eventColumns) {
        if (!existingEvents.has(name)) {
          this.db.exec(`ALTER TABLE task_events ADD COLUMN ${name} ${definition}`)
          existingEvents.add(name)
        }
      }

      this.db.exec(`
        UPDATE tasks SET status = COALESCE(status, 'open');
        UPDATE tasks SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP);
        UPDATE tasks SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP);
        UPDATE task_events SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP);
      `)

      if (this._shouldRebuildTasksTable(existingTasksBefore)) {
        this._rebuildTasksTable()
      }
      if (this._shouldRebuildTaskEventsTable(existingEventsBefore)) {
        this._rebuildTaskEventsTable(existingEventsBefore)
      }
    })()
  }

  _shouldRebuildTasksTable(existingBefore) {
    const requiredColumns = new Set([
      'id', 'session_id', 'parent_task_id', 'status', 'summary', 'owner',
      'created_at', 'updated_at',
    ])
    if ([...requiredColumns].some(name => !existingBefore.has(name))) return true

    const primaryKey = tableInfo(this.db, 'tasks')
      .filter(row => row.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map(row => row.name)
    if (primaryKey.join(',') !== 'id,session_id') return true

    const byName = new Map(tableInfo(this.db, 'tasks').map(row => [row.name, row]))
    return byName.get('id')?.notnull !== 1
      || byName.get('session_id')?.notnull !== 1
      || byName.get('status')?.notnull !== 1
      || byName.get('summary')?.notnull !== 1
  }

  _shouldRebuildTaskEventsTable(existingBefore) {
    const requiredColumns = new Set(['id', 'session_id', 'task_id', 'kind', 'detail', 'created_at'])
    if ([...requiredColumns].some(name => !existingBefore.has(name))) return true

    const id = tableInfo(this.db, 'task_events').find(row => row.name === 'id')
    if (id?.pk !== 1) return true

    const byName = new Map(tableInfo(this.db, 'task_events').map(row => [row.name, row]))
    return byName.get('session_id')?.notnull !== 1
      || byName.get('task_id')?.notnull !== 1
      || byName.get('kind')?.notnull !== 1
  }

  _rebuildTasksTable() {
    this.db.exec(`
      CREATE TABLE tasks__migration (
        id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        parent_task_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        summary TEXT NOT NULL,
        owner TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id, session_id)
      );

      INSERT OR IGNORE INTO tasks__migration (
        id, session_id, parent_task_id, status, summary, owner, created_at, updated_at
      )
      SELECT
        id,
        session_id,
        parent_task_id,
        COALESCE(status, 'open'),
        summary,
        owner,
        COALESCE(created_at, CURRENT_TIMESTAMP),
        COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)
      FROM tasks
      WHERE id IS NOT NULL AND session_id IS NOT NULL AND summary IS NOT NULL;

      DROP TABLE tasks;
      ALTER TABLE tasks__migration RENAME TO tasks;
    `)
  }

  _rebuildTaskEventsTable(existingBefore) {
    const idExpression = existingBefore.has('id') ? 'id' : 'NULL'
    this.db.exec(`
      CREATE TABLE task_events__migration (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      INSERT INTO task_events__migration (id, session_id, task_id, kind, detail, created_at)
      SELECT ${idExpression}, session_id, task_id, kind, detail, COALESCE(created_at, CURRENT_TIMESTAMP)
      FROM task_events
      WHERE session_id IS NOT NULL AND task_id IS NOT NULL AND kind IS NOT NULL;

      DROP TABLE task_events;
      ALTER TABLE task_events__migration RENAME TO task_events;
    `)
  }

  _mapTask(row) {
    if (!row) return null
    return {
      id: row.id,
      sessionId: row.session_id,
      parentTaskId: row.parent_task_id,
      status: row.status,
      summary: row.summary,
      owner: row.owner,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  _mapEvent(row) {
    if (!row) return null
    return {
      id: row.id,
      sessionId: row.session_id,
      taskId: row.task_id,
      kind: row.kind,
      detail: row.detail,
      createdAt: row.created_at,
    }
  }

  _nextId(sessionId, parentId) {
    if (parentId) {
      const prefix = `${parentId}.`
      const row = this.db.prepare(
        `SELECT id FROM tasks WHERE session_id = ? AND id LIKE ? ORDER BY id DESC LIMIT 1`
      ).get(sessionId, `${prefix}%`)

      if (row) {
        const lastNum = parseInt(row.id.split('.').pop(), 10)
        return `${prefix}${lastNum + 1}`
      }
      return `${prefix}1`
    }

    const row = this.db.prepare(
      `SELECT id FROM tasks WHERE session_id = ? AND parent_task_id IS NULL ORDER BY id DESC LIMIT 1`
    ).get(sessionId)

    if (row) {
      const num = parseInt(row.id.replace('T', ''), 10)
      return `T${num + 1}`
    }
    return 'T1'
  }

  _recordEvent(sessionId, taskId, kind, detail = null) {
    this.db.prepare(
      `INSERT INTO task_events (session_id, task_id, kind, detail) VALUES (?, ?, ?, ?)`
    ).run(sessionId, taskId, kind, detail)
  }

  create({ sessionId, summary, parentId = null, owner = null }) {
    const id = this._nextId(sessionId, parentId)
    this.db.prepare(
      `INSERT INTO tasks (id, session_id, parent_task_id, summary, owner) VALUES (?, ?, ?, ?, ?)`
    ).run(id, sessionId, parentId, summary, owner)

    this._recordEvent(sessionId, id, 'created')

    return this.get({ sessionId, id })
  }

  get({ sessionId, id }) {
    const row = this.db.prepare(
      `SELECT * FROM tasks WHERE session_id = ? AND id = ?`
    ).get(sessionId, id)
    return this._mapTask(row)
  }

  list({ sessionId, parentId = undefined } = {}) {
    let sql = 'SELECT * FROM tasks WHERE session_id = ?'
    const params = [sessionId]

    if (parentId !== undefined) {
      sql += ' AND parent_task_id = ?'
      params.push(parentId)
    }

    sql += ' ORDER BY id'
    return this.db.prepare(sql).all(...params).map(r => this._mapTask(r))
  }

  start({ sessionId, id, owner = null }) {
    const task = this.get({ sessionId, id })
    if (!task) throw new Error(`Task ${id} not found`)

    this.db.prepare(
      `UPDATE tasks SET status = 'in_progress', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ?`
    ).run(sessionId, id)

    this._recordEvent(sessionId, id, 'started')
    return this.get({ sessionId, id })
  }

  block({ sessionId, id, detail = null }) {
    this.db.prepare(
      `UPDATE tasks SET status = 'blocked', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ?`
    ).run(sessionId, id)

    this._recordEvent(sessionId, id, 'blocked', detail)
    return this.get({ sessionId, id })
  }

  unblock({ sessionId, id }) {
    this.db.prepare(
      `UPDATE tasks SET status = 'open', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ?`
    ).run(sessionId, id)

    this._recordEvent(sessionId, id, 'unblocked')
    return this.get({ sessionId, id })
  }

  done({ sessionId, id, detail = null }) {
    this.db.prepare(
      `UPDATE tasks SET status = 'done', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ?`
    ).run(sessionId, id)

    this._recordEvent(sessionId, id, 'done', detail)
    return this.get({ sessionId, id })
  }

  abandon({ sessionId, id, detail = null }) {
    this.db.prepare(
      `UPDATE tasks SET status = 'abandoned', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ?`
    ).run(sessionId, id)

    this._recordEvent(sessionId, id, 'abandoned', detail)
    return this.get({ sessionId, id })
  }

  rename({ sessionId, id, summary }) {
    this.db.prepare(
      `UPDATE tasks SET summary = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ?`
    ).run(summary, sessionId, id)

    this._recordEvent(sessionId, id, 'renamed', summary)
    return this.get({ sessionId, id })
  }

  events({ sessionId, taskId }) {
    return this.db.prepare(
      `SELECT * FROM task_events WHERE session_id = ? AND task_id = ? ORDER BY id`
    ).all(sessionId, taskId).map(r => this._mapEvent(r))
  }

  close() {
    if (this.db) {
      this.db.close()
      this.db = null
    }
  }
}
