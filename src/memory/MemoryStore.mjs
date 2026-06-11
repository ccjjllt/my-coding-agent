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

  close() {
    this.db.close()
  }
}
