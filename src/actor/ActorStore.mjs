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
    throw new Error(`Failed to create ActorStore database directory at ${dir}: ${err.message}`, { cause: err })
  }
}

export class ActorStore {
  constructor(dbPath) {
    this.dbPath = dbPath
    ensureDatabaseDir(dbPath)
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this._init()
  }

  _init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS actors (
        session_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        parent_actor_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        result TEXT,
        agent TEXT,
        description TEXT,
        context_mode TEXT,
        background INTEGER DEFAULT 0,
        tools TEXT,
        turn_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id, actor_id)
      )
    `)
    this._migrateSchema()
  }

  _migrateSchema() {
    const existingBefore = columnNames(this.db, 'actors')
    const columns = [
      ['parent_actor_id', 'TEXT'],
      ['status', "TEXT DEFAULT 'pending'"],
      ['result', 'TEXT'],
      ['agent', 'TEXT'],
      ['description', 'TEXT'],
      ['context_mode', "TEXT DEFAULT 'none'"],
      ['background', 'INTEGER DEFAULT 0'],
      ['tools', 'TEXT'],
      ['turn_count', 'INTEGER DEFAULT 0'],
      ['created_at', 'DATETIME'],
      ['updated_at', 'DATETIME'],
    ]

    this.db.transaction(() => {
      const existing = columnNames(this.db, 'actors')
      for (const [name, definition] of columns) {
        if (!existing.has(name)) {
          this.db.exec(`ALTER TABLE actors ADD COLUMN ${name} ${definition}`)
          existing.add(name)
        }
      }

      this.db.exec(`
        UPDATE actors SET status = COALESCE(status, 'pending');
        UPDATE actors SET context_mode = COALESCE(context_mode, 'none');
        UPDATE actors SET background = COALESCE(background, 0);
        UPDATE actors SET turn_count = COALESCE(turn_count, 0);
        UPDATE actors SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP);
        UPDATE actors SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP);
      `)

      if (this._shouldRebuildActorsTable(existingBefore)) {
        this._rebuildActorsTable()
      }
    })()
  }

  _shouldRebuildActorsTable(existingBefore) {
    const requiredColumns = new Set([
      'session_id', 'actor_id', 'mode', 'parent_actor_id', 'status', 'result',
      'agent', 'description', 'context_mode', 'background', 'tools', 'turn_count',
      'created_at', 'updated_at',
    ])
    if ([...requiredColumns].some(name => !existingBefore.has(name))) return true

    const primaryKey = tableInfo(this.db, 'actors')
      .filter(row => row.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map(row => row.name)
    if (primaryKey.join(',') !== 'session_id,actor_id') return true

    const byName = new Map(tableInfo(this.db, 'actors').map(row => [row.name, row]))
    return byName.get('session_id')?.notnull !== 1
      || byName.get('actor_id')?.notnull !== 1
      || byName.get('mode')?.notnull !== 1
      || byName.get('status')?.notnull !== 1
  }

  _rebuildActorsTable() {
    this.db.exec(`
      CREATE TABLE actors__migration (
        session_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        parent_actor_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        result TEXT,
        agent TEXT,
        description TEXT,
        context_mode TEXT,
        background INTEGER DEFAULT 0,
        tools TEXT,
        turn_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id, actor_id)
      );

      INSERT OR IGNORE INTO actors__migration (
        session_id, actor_id, mode, parent_actor_id, status, result, agent,
        description, context_mode, background, tools, turn_count, created_at, updated_at
      )
      SELECT
        session_id,
        actor_id,
        mode,
        parent_actor_id,
        COALESCE(status, 'pending'),
        result,
        agent,
        description,
        COALESCE(context_mode, 'none'),
        COALESCE(background, 0),
        tools,
        COALESCE(turn_count, 0),
        COALESCE(created_at, CURRENT_TIMESTAMP),
        COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)
      FROM actors
      WHERE session_id IS NOT NULL AND actor_id IS NOT NULL AND mode IS NOT NULL;

      DROP TABLE actors;
      ALTER TABLE actors__migration RENAME TO actors;
    `)
  }

  _map(row) {
    if (!row) return null
    return {
      sessionId: row.session_id,
      actorId: row.actor_id,
      mode: row.mode,
      parentActorId: row.parent_actor_id,
      status: row.status,
      result: row.result,
      agent: row.agent,
      description: row.description,
      contextMode: row.context_mode,
      background: row.background === 1,
      tools: this._parseTools(row),
      turnCount: row.turn_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  register({ sessionId, actorId, mode, parentActorId = null, agent = null, description = null, contextMode = 'none', background = false, tools = null }) {
    this.db.prepare(
      `INSERT INTO actors (session_id, actor_id, mode, parent_actor_id, agent, description, context_mode, background, tools) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(sessionId, actorId, mode, parentActorId, agent, description, contextMode, background ? 1 : 0, tools ? JSON.stringify(tools) : null)

    return this.get(sessionId, actorId)
  }

  get(sessionId, actorId) {
    const row = this.db.prepare(
      `SELECT * FROM actors WHERE session_id = ? AND actor_id = ?`
    ).get(sessionId, actorId)
    return this._map(row)
  }

  updateStatus(sessionId, actorId, status, result = null) {
    this.db.prepare(
      `UPDATE actors SET status = ?, result = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND actor_id = ?`
    ).run(status, result, sessionId, actorId)
  }

  incrementTurnCount(sessionId, actorId) {
    this.db.prepare(
      `UPDATE actors SET turn_count = turn_count + 1, updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND actor_id = ?`
    ).run(sessionId, actorId)
  }

  listBySession(sessionId) {
    return this.db.prepare(
      `SELECT * FROM actors WHERE session_id = ? ORDER BY created_at`
    ).all(sessionId).map(r => this._map(r))
  }

  listActive() {
    return this.db.prepare(
      `SELECT * FROM actors WHERE status IN ('pending', 'running') ORDER BY created_at`
    ).all().map(r => this._map(r))
  }

  recoverOrphans() {
    const result = this.db.prepare(
      `UPDATE actors SET status = 'failed', result = 'recovered orphaned actor after restart', updated_at = CURRENT_TIMESTAMP WHERE status IN ('pending', 'running')`
    ).run()
    return result.changes
  }

  findStale(thresholdMinutes = 5) {
    return this.db.prepare(
      `SELECT * FROM actors WHERE status IN ('pending', 'running') AND updated_at < datetime('now', '-' || ? || ' minutes')`
    ).all(thresholdMinutes).map(r => this._map(r))
  }

  close() {
    if (this.db) {
      this.db.close()
      this.db = null
    }
  }

  _parseTools(row) {
    if (!row.tools) return null

    try {
      return JSON.parse(row.tools)
    } catch (err) {
      const wrapped = new Error(
        `Failed to parse actors.tools JSON for actor ${row.actor_id} in session ${row.session_id} at ${this.dbPath}: ${err.message}`
      )
      wrapped.cause = err
      throw wrapped
    }
  }
}
