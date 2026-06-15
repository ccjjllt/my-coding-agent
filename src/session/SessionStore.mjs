// ============================================================
// SessionStore ?SQLite 会话持久化存?// 存储会话、消息息、消息息部件件?// ============================================================

import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { homedir } from 'os'

/**
 * 生成唯一 ID
 */
function generateId(prefix = 'id') {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${timestamp}_${random}`
}

function rowIdForDiagnostic(row) {
  return row?.id || row?.message_id || row?.session_id || '<unknown>'
}

function columnNames(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name))
}

function tableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all()
}

function hasForeignKey(db, table, from, targetTable) {
  return db.prepare(`PRAGMA foreign_key_list(${table})`).all()
    .some(row => row.from === from && row.table === targetTable)
}

/**
 * SQLite 会话存储
 * - 会话元数? * - 消息息历史
 * - 消息息部件件件（文本、工具调用、工具结果、压缩摘要）
 */
export class SessionStore {
  /**
   * @param {string} dbPath - 数据库文件路?   */
  constructor(dbPath) {
    this.dbPath = dbPath
    this.db = null
  }

  /**
   * 初始化数据库连接和表结构
   */
  init() {
    const dir = dirname(this.dbPath)
    mkdirSync(dir, { recursive: true })

    this.db = new Database(this.dbPath)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')

    this._createTables()
    this._migrateSchema()
    this._createIndexes()
    this._prepareStatements()
    return this
  }

  /**
   * 创建表结?   */
  _createTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS session (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT 'New Session',
        directory TEXT NOT NULL,
        parent_id TEXT,
        context_from TEXT,
        version TEXT DEFAULT '1.0.0',
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        time_archived INTEGER,
        summary_additions INTEGER DEFAULT 0,
        summary_deletions INTEGER DEFAULT 0,
        summary_files INTEGER DEFAULT 0,
        permission TEXT,
        metadata TEXT,
        FOREIGN KEY (parent_id) REFERENCES session(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS message (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        agent TEXT,
        model TEXT,
        parent_message_id TEXT,
        time_created INTEGER NOT NULL,
        tokens_input INTEGER DEFAULT 0,
        tokens_output INTEGER DEFAULT 0,
        tokens_cache_read INTEGER DEFAULT 0,
        tokens_cache_write INTEGER DEFAULT 0,
        cost REAL DEFAULT 0,
        error TEXT,
        metadata TEXT,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS message_part (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        FOREIGN KEY (message_id) REFERENCES message(id) ON DELETE CASCADE,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS file_history (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        message_id TEXT,
        file_path TEXT NOT NULL,
        action TEXT NOT NULL,
        content_hash TEXT,
        size INTEGER,
        timestamp INTEGER NOT NULL,
        metadata TEXT,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS todo (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        priority TEXT DEFAULT 'medium',
        position INTEGER DEFAULT 0,
        time_created INTEGER NOT NULL,
        time_updated INTEGER,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS worktree (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        path TEXT NOT NULL,
        branch TEXT,
        created_at INTEGER NOT NULL,
        metadata TEXT,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );
    `)
  }

  _migrateSchema() {
    const migrations = {
      session: [
        ['parent_id', 'TEXT'],
        ['context_from', 'TEXT'],
        ['version', "TEXT DEFAULT '1.0.0'"],
        ['time_archived', 'INTEGER'],
        ['summary_additions', 'INTEGER DEFAULT 0'],
        ['summary_deletions', 'INTEGER DEFAULT 0'],
        ['summary_files', 'INTEGER DEFAULT 0'],
        ['permission', 'TEXT'],
        ['metadata', 'TEXT'],
      ],
      message: [
        ['agent', 'TEXT'],
        ['model', 'TEXT'],
        ['parent_message_id', 'TEXT'],
        ['tokens_cache_read', 'INTEGER DEFAULT 0'],
        ['tokens_cache_write', 'INTEGER DEFAULT 0'],
        ['cost', 'REAL DEFAULT 0'],
        ['error', 'TEXT'],
        ['metadata', 'TEXT'],
      ],
      message_part: [
        ['session_id', 'TEXT'],
        ['time_created', 'INTEGER DEFAULT 0'],
      ],
      file_history: [
        ['message_id', 'TEXT'],
        ['content_hash', 'TEXT'],
        ['size', 'INTEGER'],
        ['metadata', 'TEXT'],
      ],
      todo: [
        ['priority', "TEXT DEFAULT 'medium'"],
        ['position', 'INTEGER DEFAULT 0'],
        ['time_updated', 'INTEGER'],
      ],
      worktree: [
        ['metadata', 'TEXT'],
      ],
    }

    this.db.transaction(() => {
      for (const [table, columns] of Object.entries(migrations)) {
        const existing = columnNames(this.db, table)
        for (const [name, definition] of columns) {
          if (!existing.has(name)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)
            existing.add(name)
          }
        }
      }
      this.db.exec(`
        UPDATE message_part
        SET session_id = (
          SELECT message.session_id FROM message WHERE message.id = message_part.message_id
        )
        WHERE (session_id IS NULL OR session_id = '')
          AND EXISTS (SELECT 1 FROM message WHERE message.id = message_part.message_id);

        DELETE FROM message_part
        WHERE session_id IS NULL OR session_id = ''
          OR NOT EXISTS (SELECT 1 FROM message WHERE message.id = message_part.message_id)
          OR NOT EXISTS (SELECT 1 FROM session WHERE session.id = message_part.session_id);
      `)
      this._rebuildMessagePartTableIfNeeded()
    })()
  }

  _rebuildMessagePartTableIfNeeded() {
    const columns = tableInfo(this.db, 'message_part')
    const byName = new Map(columns.map(column => [column.name, column]))
    const requiredNotNull = ['message_id', 'session_id', 'type', 'data', 'time_created']
    const missingNotNull = requiredNotNull.some(name => byName.get(name)?.notnull !== 1)
    const missingPrimaryKey = byName.get('id')?.pk !== 1
    const missingForeignKeys = !hasForeignKey(this.db, 'message_part', 'message_id', 'message')
      || !hasForeignKey(this.db, 'message_part', 'session_id', 'session')

    if (!missingNotNull && !missingPrimaryKey && !missingForeignKeys) return

    this.db.exec(`
      CREATE TABLE message_part__migration (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        FOREIGN KEY (message_id) REFERENCES message(id) ON DELETE CASCADE,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      INSERT INTO message_part__migration (id, message_id, session_id, type, data, time_created)
      SELECT id, message_id, session_id, type, data, COALESCE(time_created, 0)
      FROM message_part;

      DROP TABLE message_part;
      ALTER TABLE message_part__migration RENAME TO message_part;
    `)
  }

  _createIndexes() {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS session_directory_idx ON session(directory);
      CREATE INDEX IF NOT EXISTS session_parent_idx ON session(parent_id);
      CREATE INDEX IF NOT EXISTS session_time_updated_idx ON session(time_updated);
      CREATE INDEX IF NOT EXISTS message_session_idx ON message(session_id, time_created);
      CREATE INDEX IF NOT EXISTS part_message_idx ON message_part(message_id);
      CREATE INDEX IF NOT EXISTS part_session_idx ON message_part(session_id);
      CREATE INDEX IF NOT EXISTS file_history_session_idx ON file_history(session_id, timestamp);
      CREATE INDEX IF NOT EXISTS file_history_path_idx ON file_history(file_path);
      CREATE INDEX IF NOT EXISTS todo_session_idx ON todo(session_id, status);
    `)
  }

  /**
   * 预编译常?SQL 语句
   */
  _prepareStatements() {
    this._stmts = {
      insertSession: this.db.prepare(`
        INSERT INTO session (id, title, directory, parent_id, context_from, version, time_created, time_updated, time_archived, summary_additions, summary_deletions, summary_files, permission, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getSession: this.db.prepare(`SELECT * FROM session WHERE id = ?`),
      listSessions: this.db.prepare(`
        SELECT * FROM session WHERE directory = ? AND time_archived IS NULL
        ORDER BY time_updated DESC LIMIT ?
      `),
      listAllSessions: this.db.prepare(`
        SELECT * FROM session WHERE time_archived IS NULL
        ORDER BY time_updated DESC LIMIT ?
      `),
      listSessionIds: this.db.prepare(`SELECT id FROM session`),
      updateSession: this.db.prepare(`
        UPDATE session SET title = ?, time_updated = ?, metadata = ? WHERE id = ?
      `),
      touchSession: this.db.prepare(`
        UPDATE session SET time_updated = ? WHERE id = ?
      `),
      archiveSession: this.db.prepare(`
        UPDATE session SET time_archived = ? WHERE id = ?
      `),
      deleteSession: this.db.prepare(`DELETE FROM session WHERE id = ?`),

      insertMessage: this.db.prepare(`
        INSERT INTO message (id, session_id, role, agent, model, parent_message_id, time_created, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, cost, error, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getMessage: this.db.prepare(`SELECT * FROM message WHERE id = ?`),
      listMessages: this.db.prepare(`
        SELECT * FROM message WHERE session_id = ? ORDER BY time_created ASC
      `),
      listMessagesWithParts: this.db.prepare(`
        SELECT * FROM message WHERE session_id = ? ORDER BY time_created ASC
      `),
      updateMessage: this.db.prepare(`
        UPDATE message SET tokens_input = ?, tokens_output = ?, tokens_cache_read = ?, tokens_cache_write = ?, cost = ?, error = ?, metadata = ? WHERE id = ?
      `),
      deleteMessage: this.db.prepare(`DELETE FROM message WHERE id = ?`),
      deleteMessages: this.db.prepare(`DELETE FROM message WHERE session_id = ?`),

      insertPart: this.db.prepare(`
        INSERT INTO message_part (id, message_id, session_id, type, data, time_created)
        VALUES (?, ?, ?, ?, ?, ?)
      `),
      getParts: this.db.prepare(`SELECT * FROM message_part WHERE message_id = ? ORDER BY time_created ASC`),
      getPartsForSession: this.db.prepare(`SELECT * FROM message_part WHERE session_id = ? ORDER BY time_created ASC`),
      updatePart: this.db.prepare(`UPDATE message_part SET data = ? WHERE id = ?`),
      deletePart: this.db.prepare(`DELETE FROM message_part WHERE id = ?`),
      deletePartsForMessage: this.db.prepare(`DELETE FROM message_part WHERE message_id = ?`),
      deletePartsForSession: this.db.prepare(`DELETE FROM message_part WHERE session_id = ?`),

      // File history
      insertFileHistory: this.db.prepare(`
        INSERT INTO file_history (id, session_id, message_id, file_path, action, content_hash, size, timestamp, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getFileHistory: this.db.prepare(`
        SELECT * FROM file_history WHERE session_id = ? ORDER BY timestamp ASC
      `),
      getFileHistoryByPath: this.db.prepare(`
        SELECT * FROM file_history WHERE session_id = ? AND file_path = ? ORDER BY timestamp ASC
      `),
      deleteFileHistory: this.db.prepare(`DELETE FROM file_history WHERE session_id = ?`),

      // Todo
      insertTodo: this.db.prepare(`
        INSERT INTO todo (id, session_id, content, status, priority, position, time_created, time_updated)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getTodos: this.db.prepare(`
        SELECT * FROM todo WHERE session_id = ? ORDER BY position ASC
      `),
      updateTodo: this.db.prepare(`
        UPDATE todo SET status = ?, time_updated = ? WHERE id = ?
      `),
      deleteTodos: this.db.prepare(`DELETE FROM todo WHERE session_id = ?`),

      // Worktree
      insertWorktree: this.db.prepare(`
        INSERT INTO worktree (id, session_id, path, branch, created_at, metadata)
        VALUES (?, ?, ?, ?, ?, ?)
      `),
      getWorktrees: this.db.prepare(`
        SELECT * FROM worktree WHERE session_id = ?
      `),
      deleteWorktrees: this.db.prepare(`DELETE FROM worktree WHERE session_id = ?`),
    }
  }

  // ================================================================
  // 会话操作
  // ================================================================

  /**
   * 创建新会?   */
  createSession({ title, directory, parentId, contextFrom, permission, metadata, summary, timeArchived } = {}) {
    const now = Date.now()
    const id = generateId('session')
    this._stmts.insertSession.run(
      id,
      title || `New Session - ${new Date(now).toISOString()}`,
      directory || process.cwd(),
      parentId || null,
      contextFrom || null,
      '1.0.0',
      now,
      now,
      Number.isFinite(timeArchived) ? timeArchived : null,
      Number.isFinite(summary?.additions) ? summary.additions : 0,
      Number.isFinite(summary?.deletions) ? summary.deletions : 0,
      Number.isFinite(summary?.files) ? summary.files : 0,
      permission ? JSON.stringify(permission) : null,
      metadata ? JSON.stringify(metadata) : null,
    )
    return this.getSession(id)
  }

  /**
   * 获取会话
   */
  getSession(id) {
    const row = this._stmts.getSession.get(id)
    if (!row) return null
    return this._rowToSession(row)
  }

  /**
   * 列出会话
   */
  listSessions(directory, limit = 50) {
    if (directory) {
      return this._stmts.listSessions.all(directory, limit).map(r => this._rowToSession(r))
    }
    return this._stmts.listAllSessions.all(limit).map(r => this._rowToSession(r))
  }

  listSessionIds() {
    return this._stmts.listSessionIds.all().map(row => row.id)
  }

  /**
   * 获取最近的会话
   */
  getLatestSession(directory) {
    const sessions = this.listSessions(directory, 1)
    return sessions[0] || null
  }

  /**
   * 更新会话标题
   */
  updateSession(id, { title, metadata }) {
    const session = this.getSession(id)
    if (!session) return null
    const now = Date.now()
    this._stmts.updateSession.run(
      title || session.title,
      now,
      metadata !== undefined ? (metadata ? JSON.stringify(metadata) : null) : (session.metadata ? JSON.stringify(session.metadata) : null),
      id,
    )
    return this.getSession(id)
  }

  /**
   * 触摸会话（更新时间戳?   */
  touchSession(id) {
    this._stmts.touchSession.run(Date.now(), id)
  }

  /**
   * 归档会话
   */
  archiveSession(id) {
    this._stmts.archiveSession.run(Date.now(), id)
  }

  /**
   * 删除会话（级联删除消息息和部件件件?   */
  deleteSession(id) {
    this._stmts.deleteSession.run(id)
  }

  // ================================================================
  // 消息息操作
  // ================================================================

  /**
   * 添加消息息
   */
  addMessage({ sessionId, role, agent, model, parentMessageId, tokens, cost, error, metadata }) {
    const id = generateId('msg')
    const now = Date.now()
    this._stmts.insertMessage.run(
      id,
      sessionId,
      role,
      agent || null,
      model || null,
      parentMessageId || null,
      now,
      tokens?.input || 0,
      tokens?.output || 0,
      tokens?.cacheRead || 0,
      tokens?.cacheWrite || 0,
      cost || 0,
      error ? JSON.stringify(error) : null,
      metadata ? JSON.stringify(metadata) : null,
    )
    return this.getMessage(id)
  }

  /**
   * 获取消息息
   */
  getMessage(id) {
    const row = this._stmts.getMessage.get(id)
    if (!row) return null
    return this._rowToMessage(row)
  }

  /**
   * 列出会话的所有消息息?   */
  listMessages(sessionId) {
    return this._stmts.listMessages.all(sessionId).map(r => this._rowToMessage(r))
  }

  /**
   * 列出会话的所有消息息（带部件件件）
   */
  listMessagesWithParts(sessionId) {
    const messages = this.listMessages(sessionId)
    const allParts = this._stmts.getPartsForSession.all(sessionId)

    // 按消息息?ID 分组部件件件
    const partsByMessage = new Map()
    for (const part of allParts) {
      const msgId = part.message_id
      if (!partsByMessage.has(msgId)) partsByMessage.set(msgId, [])
      partsByMessage.get(msgId).push(this._rowToPart(part))
    }

    // 附加部件到消息
    for (const msg of messages) {
      msg.parts = partsByMessage.get(msg.id) || []
    }

    return messages
  }

  /**
   * 更新消息息（token 统计等）
   */
  updateMessage(id, { tokens, cost, error, metadata }) {
    const msg = this.getMessage(id)
    if (!msg) return null
    this._stmts.updateMessage.run(
      tokens?.input ?? msg.tokens.input,
      tokens?.output ?? msg.tokens.output,
      tokens?.cacheRead ?? msg.tokens.cacheRead,
      tokens?.cacheWrite ?? msg.tokens.cacheWrite,
      cost ?? msg.cost,
      error !== undefined ? (error ? JSON.stringify(error) : null) : (msg.error ? JSON.stringify(msg.error) : null),
      metadata !== undefined ? (metadata ? JSON.stringify(metadata) : null) : (msg.metadata ? JSON.stringify(msg.metadata) : null),
      id,
    )
    return this.getMessage(id)
  }

  /**
   * 删除消息息
   */
  deleteMessage(id) {
    this._stmts.deleteMessage.run(id)
  }

  /**
   * 删除会话的所有消息息?   */
  deleteAllMessages(sessionId) {
    this._stmts.deleteMessages.run(sessionId)
  }

  // ================================================================
  // 部件件件操作
  // ================================================================

  /**
   * 添加消息息部件件件
   */
  addPart({ messageId, sessionId, type, data }) {
    const id = generateId('part')
    const now = Date.now()
    this._stmts.insertPart.run(
      id,
      messageId,
      sessionId,
      type,
      JSON.stringify(data),
      now,
    )
    return this.getPart(id)
  }

  /**
   * 获取部件件件
   */
  getPart(id) {
    const row = this.db.prepare(`SELECT * FROM message_part WHERE id = ?`).get(id)
    if (!row) return null
    return this._rowToPart(row)
  }

  /**
   * 列出消息息的所有部件件?   */
  listParts(messageId) {
    return this._stmts.getParts.all(messageId).map(r => this._rowToPart(r))
  }

  /**
   * 更新部件件件
   */
  updatePart(id, data) {
    this._stmts.updatePart.run(JSON.stringify(data), id)
    return this.getPart(id)
  }

  /**
   * 删除部件件件
   */
  deletePart(id) {
    this._stmts.deletePart.run(id)
  }

  // ================================================================
  // 文件历史操作
  // ================================================================

  /**
   * 记录文件变更
   */
  addFileHistory(sessionId, { messageId, filePath, action, contentHash, size, metadata, timestamp }) {
    const id = generateId('fh')
    const now = Number.isFinite(timestamp) ? timestamp : Date.now()
    this._stmts.insertFileHistory.run(
      id,
      sessionId,
      messageId || null,
      filePath,
      action,
      contentHash || null,
      size || 0,
      now,
      metadata ? JSON.stringify(metadata) : null,
    )
    return { id, sessionId, filePath, action, timestamp: now }
  }

  /**
   * 获取会话的文件历?   */
  getFileHistory(sessionId) {
    return this._stmts.getFileHistory.all(sessionId).map(r => this._rowToFileHistory(r))
  }

  /**
   * 获取文件的变更历?   */
  getFileHistoryByPath(sessionId, filePath) {
    return this._stmts.getFileHistoryByPath.all(sessionId, filePath).map(r => this._rowToFileHistory(r))
  }

  // ================================================================
  // Todo 操作
  // ================================================================

  /**
   * 添加 todo
   */
  addTodo(sessionId, { content, status = 'pending', priority = 'medium', position = 0, timeCreated, timeUpdated }) {
    const id = generateId('todo')
    const now = Date.now()
    const created = Number.isFinite(timeCreated) ? timeCreated : now
    const updated = Number.isFinite(timeUpdated) ? timeUpdated : created
    this._stmts.insertTodo.run(id, sessionId, content, status, priority, position, created, updated)
    return { id, sessionId, content, status, priority, position }
  }

  /**
   * 获取会话?todos
   */
  getTodos(sessionId) {
    return this._stmts.getTodos.all(sessionId)
  }

  /**
   * 更新 todo 状?   */
  updateTodoStatus(id, status) {
    this._stmts.updateTodo.run(status, Date.now(), id)
  }

  // ================================================================
  // Worktree 操作
  // ================================================================

  /**
   * 记录工作?   */
  addWorktree(sessionId, { path, branch, metadata, createdAt }) {
    const id = generateId('wt')
    const now = Number.isFinite(createdAt) ? createdAt : Date.now()
    this._stmts.insertWorktree.run(id, sessionId, path, branch || null, now, metadata ? JSON.stringify(metadata) : null)
    return { id, sessionId, path, branch, createdAt: now }
  }

  /**
   * 获取会话的工作树
   */
  getWorktrees(sessionId) {
    return this._stmts.getWorktrees.all(sessionId).map(r => this._rowToWorktree(r))
  }

  // ================================================================
  // 富恢复操?  // ================================================================

  /**
   * 获取会话的完整状态（用于恢复?   */
  getSessionState(sessionId) {
    const session = this.getSession(sessionId)
    if (!session) return null

    return {
      session,
      messages: this.listMessagesWithParts(sessionId),
      fileHistory: this.getFileHistory(sessionId),
      todos: this.getTodos(sessionId),
      worktrees: this.getWorktrees(sessionId),
    }
  }

  // ================================================================
  // 事务操作
  // ================================================================

  /**
   * 在事务中执行操作
   */
  transaction(fn) {
    return this.db.transaction(fn)()
  }

  // ================================================================
  // 关闭连接
  // ================================================================

  close() {
    if (this.db) {
      this.db.close()
      this.db = null
    }
  }

  // ================================================================
  // 行转?  // ================================================================

  _rowToSession(row) {
    return {
      id: row.id,
      title: row.title,
      directory: row.directory,
      parentId: row.parent_id,
      contextFrom: row.context_from,
      version: row.version,
      time: {
        created: row.time_created,
        updated: row.time_updated,
        archived: row.time_archived,
      },
      summary: {
        additions: row.summary_additions,
        deletions: row.summary_deletions,
        files: row.summary_files,
      },
      permission: this._parseJSONColumn(row, 'session', 'permission'),
      metadata: this._parseJSONColumn(row, 'session', 'metadata'),
    }
  }

  _rowToMessage(row) {
    return {
      id: row.id,
      sessionId: row.session_id,
      role: row.role,
      agent: row.agent,
      model: row.model,
      parentMessageId: row.parent_message_id,
      time: { created: row.time_created },
      tokens: {
        input: row.tokens_input,
        output: row.tokens_output,
        cacheRead: row.tokens_cache_read,
        cacheWrite: row.tokens_cache_write,
      },
      cost: row.cost,
      error: this._parseJSONColumn(row, 'message', 'error'),
      metadata: this._parseJSONColumn(row, 'message', 'metadata'),
      parts: [], // 由调用者填?
        }
  }

  _rowToPart(row) {
    return {
      id: row.id,
      messageId: row.message_id,
      sessionId: row.session_id,
      type: row.type,
      data: this._parseJSONColumn(row, 'message_part', 'data'),
      time: { created: row.time_created },
    }
  }

  _rowToFileHistory(row) {
    return {
      id: row.id,
      sessionId: row.session_id,
      messageId: row.message_id,
      filePath: row.file_path,
      action: row.action,
      contentHash: row.content_hash,
      size: row.size,
      timestamp: row.timestamp,
      metadata: this._parseJSONColumn(row, 'file_history', 'metadata'),
    }
  }

  _rowToWorktree(row) {
    return {
      id: row.id,
      sessionId: row.session_id,
      path: row.path,
      branch: row.branch,
      createdAt: row.created_at,
      metadata: this._parseJSONColumn(row, 'worktree', 'metadata'),
    }
  }

  _parseJSONColumn(row, table, column) {
    const value = row[column]
    if (value === null || value === undefined || value === '') return null

    try {
      return JSON.parse(value)
    } catch (err) {
      const wrapped = new Error(
        `Failed to parse ${table}.${column} JSON for row ${rowIdForDiagnostic(row)} in ${this.dbPath}: ${err.message}`
      )
      wrapped.cause = err
      throw wrapped
    }
  }
}
