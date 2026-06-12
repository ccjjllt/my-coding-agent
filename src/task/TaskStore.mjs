import Database from 'better-sqlite3'

export class TaskStore {
  constructor(dbPath) {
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
    this.db.close()
  }
}
