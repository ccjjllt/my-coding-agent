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
    throw new Error(`Failed to create MemoryStore database directory at ${dir}: ${err.message}`, { cause: err })
  }
}

/**
 * 构造安全的 FTS5 MATCH 表达式。
 * 把查询按空白切成 token，每个 token 用双引号包成字面 phrase（内嵌引号转义），
 * 用空格连接（FTS5 默认 AND）。
 *  - 单 token（如 `function(arg)`）→ 精确 phrase，避免 FTS5 把 `(` 当语法；
 *  - 多 token（如 `add error handling`）→ 三词都需命中（AND），召回率远高于整体 phrase。
 * 空查询返回空串（调用方应据此跳过 MATCH）。
 */
function buildFtsMatch(query) {
  const raw = String(query || '').trim()
  if (!raw) return ''
  const tokens = raw.split(/\s+/).filter(Boolean)
  if (!tokens.length) return ''
  return tokens.map(t => `"${t.replace(/"/g, '""')}"`).join(' ')
}

export class MemoryStore {
  constructor(dbPath, options = {}) {
    ensureDatabaseDir(dbPath)
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    // P1.7 Bug#12：FTS 错误此前被 `catch {}` 静默吞掉，降级到 LIKE 完全不可见。
    // 这里提供一个错误回调钩子，调用方（MemoryManager）可注入事件总线发布，
    // 让 FTS 降级可观测。默认 fallback 到 console.warn 保证总有可见输出。
    this._onError = typeof options.onError === 'function'
      ? options.onError
      : (info) => { try { console.warn('[MemoryStore]', info.scope, info?.error?.message || info.error) } catch {} }
    this._init()
  }

  /**
   * 上报一个非致命错误（FTS 降级、reconcile 失败等）。
   * 这些错误不影响主流程，但必须可观测，便于诊断"召回为什么变差了"。
   */
  _reportError(scope, error, extra = {}) {
    try {
      this._onError({ scope, error, ...extra })
    } catch {
      // 错误上报本身失败不能影响主流程
    }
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

    this._migrateSchema()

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

    // P2-M2 修复：AFTER UPDATE 触发器此前无列限定，recordAccess（只改 access_count/last_accessed）
    // 也会触发 FTS delete+insert 重建索引，造成每次召回命中的稳定 CPU/IO 税。
    // 改为 AFTER UPDATE OF content, category，仅当被索引列真变才重建。
    // 需先 DROP 旧触发器（CREATE TRIGGER IF NOT EXISTS 不会替换既有同名触发器）。
    this.db.exec(`DROP TRIGGER IF EXISTS memories_au`)
    this.db.exec(`
      CREATE TRIGGER memories_au AFTER UPDATE OF content, category ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, content) VALUES('delete', old.id, old.content);
        INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
      END
    `)

    this.reconcileSync()
  }

  _migrateSchema() {
    const existingBefore = columnNames(this.db, 'memories')
    const columns = [
      ['id', 'INTEGER'],
      ['project_hash', 'TEXT'],
      ['session_id', 'TEXT'],
      ['created_at', 'DATETIME'],
      ['updated_at', 'DATETIME'],
      ['last_accessed', 'DATETIME'],
      ['access_count', 'INTEGER DEFAULT 0'],
      // C2：记忆来源标签列。向后兼容（既有行 source 为 NULL，视为 'manual'）。
      ['source', 'TEXT'],
    ]

    this.db.transaction(() => {
      const existing = columnNames(this.db, 'memories')
      for (const [name, definition] of columns) {
        if (!existing.has(name)) {
          this.db.exec(`ALTER TABLE memories ADD COLUMN ${name} ${definition}`)
          existing.add(name)
        }
      }

      this.db.exec(`
        UPDATE memories SET access_count = COALESCE(access_count, 0);
        UPDATE memories SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP);
        UPDATE memories SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP);
        UPDATE memories SET source = COALESCE(source, 'manual');
      `)

      if (this._shouldRebuildMemoriesTable(existingBefore)) {
        this._rebuildMemoriesTable(existingBefore)
      }
    })()
  }

  _shouldRebuildMemoriesTable(existingBefore) {
    const requiredColumns = new Set([
      'id', 'category', 'content', 'project_hash', 'session_id', 'created_at',
      'updated_at', 'last_accessed', 'access_count', 'source',
    ])
    if ([...requiredColumns].some(name => !existingBefore.has(name))) return true

    const byName = new Map(tableInfo(this.db, 'memories').map(row => [row.name, row]))
    return byName.get('id')?.pk !== 1
      || byName.get('category')?.notnull !== 1
      || byName.get('content')?.notnull !== 1
  }

  _rebuildMemoriesTable(existingBefore) {
    const idExpression = existingBefore.has('id') ? 'id' : 'NULL'
    const sourceExpression = existingBefore.has('source') ? 'source' : "'manual'"
    this.db.exec(`
      CREATE TABLE memories__migration (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        project_hash TEXT,
        session_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_accessed DATETIME,
        access_count INTEGER DEFAULT 0,
        source TEXT
      );

      INSERT INTO memories__migration (
        id, category, content, project_hash, session_id, created_at, updated_at, last_accessed, access_count, source
      )
      SELECT
        ${idExpression},
        category,
        content,
        project_hash,
        session_id,
        COALESCE(created_at, CURRENT_TIMESTAMP),
        COALESCE(updated_at, created_at, CURRENT_TIMESTAMP),
        last_accessed,
        COALESCE(access_count, 0),
        COALESCE(${sourceExpression}, 'manual')
      FROM memories
      WHERE category IS NOT NULL AND content IS NOT NULL;

      DROP TABLE memories;
      ALTER TABLE memories__migration RENAME TO memories;
    `)
    // DROP/RENAME 后 FTS 外部内容表漂移（指向已删除的表），必须强制 rebuild。
    this._forceFtsRebuild = true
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
      source: row.source || 'manual',
    }
  }

  create({ category, content, projectHash = null, sessionId = null, source = 'manual' }) {
    const stmt = this.db.prepare(`
      INSERT INTO memories (category, content, project_hash, session_id, source)
      VALUES (?, ?, ?, ?, ?)
    `)
    const result = stmt.run(category, content, projectHash, sessionId, source)
    return result.lastInsertRowid
  }

  get(id) {
    const stmt = this.db.prepare('SELECT * FROM memories WHERE id = ?')
    return this._mapRow(stmt.get(id))
  }

  /**
   * 搜索记忆。C1：默认走 FTS5（此前用 LIKE 全表扫描，FTS5 建好却从不查）。
   * FTS5 出错时回退 LIKE，保证可用性。
   * 设 options.useFts=false 或 env CHOVY_MEMORY_SEARCH=like 可强制 LIKE。
   */
  search(query, { category = null, limit = 10, useFts } = {}) {
    const wantFts = useFts !== false
      && process.env.CHOVY_MEMORY_SEARCH !== 'like'
    if (wantFts) {
      try {
        return this.ftsSearch(query, { category, limit })
      } catch (err) {
        // P1.7 Bug#12：FTS 出错（如查询语法）回退 LIKE。此前 catch {} 完全静默，
        // 降级不可见。现在上报错误，保留降级行为（可用性优先）。
        this._reportError('fts-search', err, { query: String(query).slice(0, 200), fallback: 'like' })
      }
    }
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

  /**
   * P1.4：批量记录访问。此前 loadContext 对每条召回的记忆单独调用 recordAccess，
   * N 条记忆 = N 次 UPDATE（每次都走 better-sqlite3 同步 prepare+run）。
   * 现在合并为单条 `UPDATE ... WHERE id IN (...)`，把 N 次往返压成 1 次。
   * @param {number[]} ids
   */
  recordAccessBatch(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return
    // 防注入：只接受数字 id，分批避免 SQLite 变量数上限（SQLITE_MAX_VARIABLE_NUMBER，通常 999/32766）
    const safeIds = ids.filter(id => Number.isFinite(id) && id > 0)
    if (safeIds.length === 0) return
    const BATCH = 500
    for (let i = 0; i < safeIds.length; i += BATCH) {
      const chunk = safeIds.slice(i, i + BATCH)
      const placeholders = chunk.map(() => '?').join(',')
      this.db.prepare(`
        UPDATE memories
        SET access_count = access_count + 1, last_accessed = CURRENT_TIMESTAMP
        WHERE id IN (${placeholders})
      `).run(...chunk)
    }
  }

  delete(id) {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
  }

  ftsSearch(query, { category = null, projectHash = undefined, limit = 10 } = {}) {
    // P2-M1 修复：FTS5 把 " * : ( ) ^ 等 FTS5 操作符当语法。用户/LLM 召回 prompt 几乎必含
    // 这些字符（如 function(arg)、path/to:x），直接 MATCH 会抛 syntax error 并被 search()
    // 的 catch 静默吞掉、退化为 LIKE，丢失相关性且无日志。
    //
    // 安全构造：把查询按空白切成 token，每个 token 用双引号包成字面 phrase（内嵌引号转义），
    // 再用空格连接（FTS5 默认 AND）。这样：
    //  - 单 token（如 "function(arg)"）→ 精确 phrase 匹配，避免语法错误；
    //  - 多 token 自然语言（如 "add error handling"）→ 三个词都需命中（FTS AND），比整体 phrase
    //    （要求连续 "add error handling" 出现）召回率高得多。
    const raw = String(query || '').trim()
    const safeQuery = buildFtsMatch(raw)
    const conditions = ['memories.id IN (SELECT rowid FROM memories_fts WHERE memories_fts MATCH ?)']
    const params = [safeQuery]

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

  /**
   * C1：同步 FTS 索引。此前每次启动都无条件 rebuild（O(N) 启动税）。
   * 改为：仅当 memories 表行数与 memories_fts 行数不一致，或发生了表重建
   *（_rebuildMemoriesTable 置 _forceFtsRebuild）时才 rebuild。
   */
  reconcileSync() {
    if (this._forceFtsRebuild) {
      this.db.prepare("INSERT INTO memories_fts(memories_fts) VALUES('rebuild')").run()
      this._forceFtsRebuild = false
      const memCount = this.db.prepare('SELECT COUNT(*) AS n FROM memories').get().n
      return { indexed: memCount, rebuilt: true }
    }
    const memCount = this.db.prepare('SELECT COUNT(*) AS n FROM memories').get().n
    let ftsCount = 0
    try {
      ftsCount = this.db.prepare('SELECT COUNT(*) AS n FROM memories_fts').get().n
    } catch (err) {
      // FTS 表不存在或损坏 → 需要 rebuild。P1.7 Bug#12：上报以便观测（此前静默）。
      this._reportError('fts-reconcile-count', err, { fallback: 'rebuild' })
      ftsCount = -1
    }
    if (memCount !== ftsCount) {
      this.db.prepare("INSERT INTO memories_fts(memories_fts) VALUES('rebuild')").run()
    }
    return { indexed: memCount, rebuilt: memCount !== ftsCount }
  }

  close() {
    if (!this.db?.open) return
    this.db.close()
  }
}
