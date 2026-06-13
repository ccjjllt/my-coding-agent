import Database from 'better-sqlite3'

export class MemoryStore {
  constructor(dbPath) {
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this._init()
  }

  _init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        project_hash TEXT,
        session_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_accessed DATETIME,
        access_count INTEGER DEFAULT 0
      )
    `)

    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        content,
        content='memories',
        content_rowid='id'
      )
    `)

    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
      END
    `)

    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, content) VALUES('delete', old.id, old.content);
      END
    `)

    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, content) VALUES('delete', old.id, old.content);
        INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
      END
    `)
  }

  _mapRow(row) {
    if (!row) return null
    return {
      id: row.id,
      category: row.category,
      content: row.content,
      projectHash: row.project_hash,
      sessionId: row.session_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastAccessed: row.last_accessed,
      accessCount: row.access_count,
    }
  }

  create({ category, content, projectHash = null, sessionId = null }) {
    const stmt = this.db.prepare(`
      INSERT INTO memories (category, content, project_hash, session_id)
      VALUES (?, ?, ?, ?)
    `)
    const result = stmt.run(category, content, projectHash, sessionId)
    return result.lastInsertRowid
  }

  get(id) {
    const stmt = this.db.prepare('SELECT * FROM memories WHERE id = ?')
    return this._mapRow(stmt.get(id))
  }

  search(query, { category = null, limit = 10 } = {}) {
    let sql = 'SELECT * FROM memories WHERE content LIKE ?'
    const params = [`%${query}%`]
    if (category) {
      sql += ' AND category = ?'
      params.push(category)
    }
    sql += ' ORDER BY access_count DESC, updated_at DESC LIMIT ?'
    params.push(limit)
    return this.db.prepare(sql).all(...params).map(r => this._mapRow(r))
  }

  getByProject(projectHash) {
    return this.db.prepare(
      'SELECT * FROM memories WHERE project_hash = ? ORDER BY updated_at DESC'
    ).all(projectHash).map(r => this._mapRow(r))
  }

  getGlobal() {
    return this.db.prepare(
      'SELECT * FROM memories WHERE project_hash IS NULL ORDER BY updated_at DESC'
    ).all().map(r => this._mapRow(r))
  }

  recordAccess(id) {
    this.db.prepare(`
      UPDATE memories
      SET access_count = access_count + 1, last_accessed = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(id)
  }

  delete(id) {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
  }

  ftsSearch(query, { category = null, projectHash = undefined, limit = 10 } = {}) {
    const conditions = ['memories.id IN (SELECT rowid FROM memories_fts WHERE memories_fts MATCH ?)']
    const params = [query]

    if (category) {
      conditions.push('category = ?')
      params.push(category)
    }

    if (projectHash !== undefined) {
      if (projectHash === null) {
        conditions.push('project_hash IS NULL')
      } else {
        conditions.push('project_hash = ?')
        params.push(projectHash)
      }
    }

    const sql = `SELECT * FROM memories WHERE ${conditions.join(' AND ')} ORDER BY access_count DESC, updated_at DESC LIMIT ?`
    params.push(limit)

    return this.db.prepare(sql).all(...params).map(r => this._mapRow(r))
  }

  reconcileSync() {
    const memories = this.db.prepare('SELECT id, content FROM memories').all()

    this.db.exec("DELETE FROM memories_fts")

    const insert = this.db.prepare('INSERT INTO memories_fts(rowid, content) VALUES (?, ?)')
    let indexed = 0

    for (const row of memories) {
      insert.run(row.id, row.content)
      indexed++
    }

    return { indexed }
  }

  close() {
    if (!this.db?.open) return
    this.db.close()
  }
}
