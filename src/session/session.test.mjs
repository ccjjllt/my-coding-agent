// ============================================================
// Session & Context 系统测试
// ============================================================

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join, relative } from 'path'
import { tmpdir } from 'os'
import Database from 'better-sqlite3'
import { SessionStore } from './SessionStore.mjs'
import { SessionManager } from './SessionManager.mjs'
import { ContextCompactor, PressureLevel } from './ContextCompactor.mjs'
import { toolResultSessionDir } from '../services/tool-result-storage.mjs'

function createArtifactBackedToolResult(activeManager, session) {
  const dir = toolResultSessionDir(activeManager.cwd, session.id)
  mkdirSync(dir, { recursive: true })
  const artifactName = 'FileRead-deadbeef.txt'
  const filePath = join(dir, artifactName)
  const displayPath = relative(activeManager.cwd, filePath).replace(/\\/g, '/')
  const replacement = [
    '[Large tool result persisted]',
    'Tool: FileRead',
    'Original chars: 120000',
    `Full content path: ${displayPath}`,
    '',
    'Preview:',
    'preview text',
    '',
    `[...full tool result saved to ${displayPath}]`,
  ].join('\n')

  writeFileSync(filePath, 'complete persisted content', 'utf-8')
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
    version: 1,
    records: [{
      kind: 'tool-result',
      toolUseId: 'tool-1',
      toolName: 'FileRead',
      contentHash: 'hash-1',
      originalChars: 120000,
      filePath,
      displayPath,
      replacement,
    }],
  }, null, 2), 'utf-8')

  const msg = activeManager.addAssistantMessage(session.id, {})
  activeManager.addToolResultPart(msg.id, session.id, {
    toolUseId: 'tool-1',
    output: replacement,
    isError: false,
  })

  return { artifactName, dir, displayPath, filePath, replacement }
}

describe('SessionStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'session-test-'))
    store = new SessionStore(join(tempDir, 'test.db')).init()
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('创建会话', () => {
    const session = store.createSession({ title: 'Test Session', directory: '/test' })
    assert.ok(session.id)
    assert.strictEqual(session.title, 'Test Session')
    assert.strictEqual(session.directory, '/test')
  })

  it('获取会话', () => {
    const created = store.createSession({ title: 'Get Test' })
    const fetched = store.getSession(created.id)
    assert.ok(fetched)
    assert.strictEqual(fetched.id, created.id)
    assert.strictEqual(fetched.title, 'Get Test')
  })

  it('列出会话', () => {
    store.createSession({ title: 'List 1', directory: '/dir1' })
    store.createSession({ title: 'List 2', directory: '/dir1' })
    store.createSession({ title: 'List 3', directory: '/dir2' })

    const dir1Sessions = store.listSessions('/dir1')
    assert.ok(dir1Sessions.length >= 2)

    const allSessions = store.listSessions(null)
    assert.ok(allSessions.length >= 3)
  })

  it('更新会话', () => {
    const session = store.createSession({ title: 'Original' })
    const updated = store.updateSession(session.id, { title: 'Updated' })
    assert.strictEqual(updated.title, 'Updated')
  })

  it('归档会话', () => {
    const session = store.createSession({ title: 'Archive Test' })
    store.archiveSession(session.id)
    const activeSessions = store.listSessions(session.directory)
    const found = activeSessions.find(s => s.id === session.id)
    assert.strictEqual(found, undefined)
  })

  it('删除会话', () => {
    const session = store.createSession({ title: 'Delete Test' })
    store.deleteSession(session.id)
    const fetched = store.getSession(session.id)
    assert.strictEqual(fetched, null)
  })

  it('添加消息', () => {
    const session = store.createSession()
    const msg = store.addMessage({
      sessionId: session.id,
      role: 'user',
      agent: 'main',
      model: 'test-model',
    })
    assert.ok(msg.id)
    assert.strictEqual(msg.role, 'user')
    assert.strictEqual(msg.sessionId, session.id)
  })

  it('列出消息', () => {
    const session = store.createSession()
    store.addMessage({ sessionId: session.id, role: 'user' })
    store.addMessage({ sessionId: session.id, role: 'assistant' })
    store.addMessage({ sessionId: session.id, role: 'user' })

    const messages = store.listMessages(session.id)
    assert.strictEqual(messages.length, 3)
    assert.strictEqual(messages[0].role, 'user')
    assert.strictEqual(messages[1].role, 'assistant')
    assert.strictEqual(messages[2].role, 'user')
  })

  it('添加消息部件', () => {
    const session = store.createSession()
    const msg = store.addMessage({ sessionId: session.id, role: 'assistant' })

    const part = store.addPart({
      messageId: msg.id,
      sessionId: session.id,
      type: 'text',
      data: { text: 'Hello!' },
    })
    assert.ok(part.id)
    assert.strictEqual(part.type, 'text')
    assert.strictEqual(part.data.text, 'Hello!')
  })

  it('列出消息带部�', () => {
    const session = store.createSession()
    const msg = store.addMessage({ sessionId: session.id, role: 'assistant' })

    store.addPart({ messageId: msg.id, sessionId: session.id, type: 'text', data: { text: 'Hello' } })
    store.addPart({ messageId: msg.id, sessionId: session.id, type: 'tool_use', data: { toolName: 'bash', input: {} } })

    const messages = store.listMessagesWithParts(session.id)
    assert.strictEqual(messages.length, 1)
    assert.strictEqual(messages[0].parts.length, 2)
    assert.strictEqual(messages[0].parts[0].type, 'text')
    assert.strictEqual(messages[0].parts[1].type, 'tool_use')
  })

  it('事务操作', () => {
    const session = store.createSession()
    store.transaction(() => {
      store.addMessage({ sessionId: session.id, role: 'user' })
      store.addMessage({ sessionId: session.id, role: 'assistant' })
    })

    const messages = store.listMessages(session.id)
    assert.strictEqual(messages.length, 2)
  })

  it('migrates legacy session database schemas on startup', () => {
    const dir = mkdtempSync(join(tmpdir(), 'legacy-session-schema-'))
    const dbPath = join(dir, 'legacy.db')
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        directory TEXT NOT NULL,
        version TEXT DEFAULT '1.0.0',
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL
      );
      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        tokens_input INTEGER DEFAULT 0,
        tokens_output INTEGER DEFAULT 0
      );
      CREATE TABLE message_part (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT NOT NULL
      );
      INSERT INTO session (id, title, directory, time_created, time_updated)
        VALUES ('legacy-session', 'Legacy Session', '/legacy', 1, 2);
      INSERT INTO message (id, session_id, role, time_created, tokens_input, tokens_output)
        VALUES ('legacy-message', 'legacy-session', 'assistant', 3, 4, 5);
      INSERT INTO message_part (id, message_id, type, data)
        VALUES ('legacy-part', 'legacy-message', 'text', '{"text":"hello from old db"}');
    `)
    legacy.close()

    const migrated = new SessionStore(dbPath).init()
    try {
      const legacySession = migrated.getSession('legacy-session')
      const messages = migrated.listMessagesWithParts('legacy-session')
      const columns = new Set(migrated.db.prepare('PRAGMA table_info(session)').all().map(row => row.name))
      const partColumns = migrated.db.prepare('PRAGMA table_info(message_part)').all()
      const partColumnsByName = new Map(partColumns.map(row => [row.name, row]))
      const partForeignKeys = migrated.db.prepare('PRAGMA foreign_key_list(message_part)').all()

      assert.strictEqual(legacySession.parentId, null)
      assert.deepStrictEqual(legacySession.summary, { additions: 0, deletions: 0, files: 0 })
      assert.ok(columns.has('parent_id'))
      assert.ok(columns.has('time_archived'))
      assert.ok(partColumnsByName.has('session_id'))
      for (const name of ['message_id', 'session_id', 'type', 'data', 'time_created']) {
        assert.strictEqual(partColumnsByName.get(name).notnull, 1)
      }
      assert.strictEqual(partColumnsByName.get('id').pk, 1)
      assert.ok(partForeignKeys.some(row => row.from === 'message_id' && row.table === 'message'))
      assert.ok(partForeignKeys.some(row => row.from === 'session_id' && row.table === 'session'))
      assert.strictEqual(messages.length, 1)
      assert.strictEqual(messages[0].parts.length, 1)
      assert.strictEqual(messages[0].parts[0].sessionId, 'legacy-session')
      assert.strictEqual(messages[0].parts[0].data.text, 'hello from old db')
      assert.throws(
        () => migrated.db.prepare(`
          INSERT INTO message_part (id, message_id, session_id, type, data, time_created)
          VALUES ('bad-part', 'missing-message', 'legacy-session', 'text', '{}', 4)
        `).run(),
        /FOREIGN KEY constraint failed/
      )

      const created = migrated.createSession({
        title: 'Post Migration Session',
        directory: '/legacy',
        permission: { mode: 'default' },
        summary: { additions: 1, deletions: 0, files: 1 },
      })
      assert.strictEqual(created.title, 'Post Migration Session')
      assert.deepStrictEqual(created.permission, { mode: 'default' })
      assert.deepStrictEqual(created.summary, { additions: 1, deletions: 0, files: 1 })
    } finally {
      migrated.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('drops unrecoverable legacy message parts before restoring message_part constraints', () => {
    const dir = mkdtempSync(join(tmpdir(), 'legacy-session-orphan-part-'))
    const dbPath = join(dir, 'legacy.db')
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        directory TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL
      );
      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        tokens_input INTEGER DEFAULT 0,
        tokens_output INTEGER DEFAULT 0
      );
      CREATE TABLE message_part (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT NOT NULL
      );
      INSERT INTO session (id, title, directory, time_created, time_updated)
        VALUES ('legacy-session', 'Legacy Session', '/legacy', 1, 2);
      INSERT INTO message (id, session_id, role, time_created, tokens_input, tokens_output)
        VALUES ('legacy-message', 'legacy-session', 'assistant', 3, 4, 5);
      INSERT INTO message_part (id, message_id, type, data)
        VALUES ('kept-part', 'legacy-message', 'text', '{"text":"kept"}');
      INSERT INTO message_part (id, message_id, type, data)
        VALUES ('orphan-part', 'missing-message', 'text', '{"text":"drop"}');
    `)
    legacy.close()

    const migrated = new SessionStore(dbPath).init()
    try {
      const parts = migrated.db.prepare('SELECT id FROM message_part ORDER BY id').all()
      const partColumnsByName = new Map(migrated.db.prepare('PRAGMA table_info(message_part)').all().map(row => [row.name, row]))

      assert.deepStrictEqual(parts.map(row => row.id), ['kept-part'])
      assert.strictEqual(partColumnsByName.get('session_id').notnull, 1)
      assert.throws(
        () => migrated.db.prepare(`
          INSERT INTO message_part (id, message_id, session_id, type, data, time_created)
          VALUES ('null-session-part', 'legacy-message', NULL, 'text', '{}', 4)
        `).run(),
        /NOT NULL constraint failed: message_part\.session_id/
      )
    } finally {
      migrated.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reports corrupt session JSON columns with table, column, row, and database path', () => {
    const session = store.createSession({ permission: { mode: 'default' }, metadata: { ok: true } })
    store.db.prepare('UPDATE session SET metadata = ? WHERE id = ?').run('{bad json', session.id)

    assert.throws(
      () => store.getSession(session.id),
      new RegExp(`Failed to parse session\\.metadata JSON for row ${session.id} in .*test\\.db`)
    )
  })

  it('reports corrupt message JSON columns with table, column, row, and database path', () => {
    const session = store.createSession()
    const message = store.addMessage({ sessionId: session.id, role: 'assistant', error: { message: 'boom' } })
    store.db.prepare('UPDATE message SET error = ? WHERE id = ?').run('{bad json', message.id)

    assert.throws(
      () => store.getMessage(message.id),
      new RegExp(`Failed to parse message\\.error JSON for row ${message.id} in .*test\\.db`)
    )
  })

  it('preserves existing message JSON columns when updating only usage fields', () => {
    const session = store.createSession()
    const message = store.addMessage({
      sessionId: session.id,
      role: 'assistant',
      error: { message: 'boom' },
      metadata: { retryable: false },
    })

    const updated = store.updateMessage(message.id, { tokens: { input: 12 } })

    assert.strictEqual(updated.tokens.input, 12)
    assert.deepStrictEqual(updated.error, { message: 'boom' })
    assert.deepStrictEqual(updated.metadata, { retryable: false })
  })

  it('reports corrupt message part JSON columns with table, column, row, and database path', () => {
    const session = store.createSession()
    const message = store.addMessage({ sessionId: session.id, role: 'assistant' })
    const part = store.addPart({ messageId: message.id, sessionId: session.id, type: 'text', data: { text: 'ok' } })
    store.db.prepare('UPDATE message_part SET data = ? WHERE id = ?').run('{bad json', part.id)

    assert.throws(
      () => store.getPart(part.id),
      new RegExp(`Failed to parse message_part\\.data JSON for row ${part.id} in .*test\\.db`)
    )
  })

  it('returns structured file history and worktree metadata', () => {
    const session = store.createSession()
    const fileHistory = store.addFileHistory(session.id, {
      filePath: '/tmp/demo.txt',
      action: 'edit',
      contentHash: 'abc123',
      size: 42,
      metadata: { tool: 'FileEdit' },
    })
    const worktree = store.addWorktree(session.id, {
      path: '/tmp/worktree',
      branch: 'feature/session-json',
      metadata: { source: 'test' },
    })

    const history = store.getFileHistory(session.id)
    const worktrees = store.getWorktrees(session.id)

    assert.deepStrictEqual(history.find(item => item.id === fileHistory.id).metadata, { tool: 'FileEdit' })
    assert.deepStrictEqual(worktrees.find(item => item.id === worktree.id).metadata, { source: 'test' })
  })

  it('reports corrupt file history and worktree JSON columns with diagnostics', () => {
    const session = store.createSession()
    const fileHistory = store.addFileHistory(session.id, {
      filePath: '/tmp/bad.txt',
      action: 'edit',
      metadata: { ok: true },
    })
    const worktree = store.addWorktree(session.id, {
      path: '/tmp/bad-worktree',
      branch: 'feature/bad',
      metadata: { ok: true },
    })

    store.db.prepare('UPDATE file_history SET metadata = ? WHERE id = ?').run('{bad json', fileHistory.id)
    assert.throws(
      () => store.getFileHistory(session.id),
      new RegExp(`Failed to parse file_history\\.metadata JSON for row ${fileHistory.id} in .*test\\.db`)
    )

    store.db.prepare('UPDATE file_history SET metadata = ? WHERE id = ?').run(JSON.stringify({ ok: true }), fileHistory.id)
    store.db.prepare('UPDATE worktree SET metadata = ? WHERE id = ?').run('{bad json', worktree.id)
    assert.throws(
      () => store.getWorktrees(session.id),
      new RegExp(`Failed to parse worktree\\.metadata JSON for row ${worktree.id} in .*test\\.db`)
    )
  })
})

describe('SessionManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'session-mgr-test-'))
    manager = new SessionManager({ dataDir: tempDir, cwd: '/test/cwd' }).init()
  })

  after(() => {
    manager.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('创建会话', () => {
    const session = manager.createSession({ title: 'Manager Test' })
    assert.ok(session.id)
    assert.strictEqual(session.title, 'Manager Test')
  })

  it('获取最新会�', () => {
    // 清除之前的测试会�
    const existingSessions = manager.listSessions()
    for (const s of existingSessions) {
      manager.deleteSession(s.id)
    }

    const first = manager.createSession({ title: 'First' })
    const second = manager.createSession({ title: 'Second' })
    const latest = manager.getLatestSession()
    assert.ok(latest)
    // 最新的会话应该�?First �?Second（因为它们可能在同一毫秒创建�
    assert.ok(latest.id === first.id || latest.id === second.id)
  })

  it('恢复会话', () => {
    const session = manager.createSession({ title: 'Resume Test' })
    const resumed = manager.resumeSession(session.id)
    assert.ok(resumed)
    assert.strictEqual(resumed.id, session.id)
  })

  it('分叉会话', () => {
    const source = manager.createSession({ title: 'Source' })
    const msg1 = manager.addUserMessage(source.id, { text: 'Hello' })
    const msg2 = manager.addAssistantMessage(source.id, {})

    const forked = manager.forkSession(source.id)
    assert.ok(forked)
    assert.ok(forked.id !== source.id)
    assert.ok(forked.title.includes('fork'))

    const forkedMessages = manager.getMessages(forked.id)
    assert.strictEqual(forkedMessages.length, 2)
  })

  it('rolls back forked sessions when message copying fails', () => {
    const source = manager.createSession({ title: 'Fork Rollback Source' })
    manager.addUserMessage(source.id, { text: 'Hello' })
    const before = manager.listSessions({ limit: 1000 }).length

    const originalAddPart = manager.store.addPart.bind(manager.store)
    manager.store.addPart = (...args) => {
      const data = args[0]?.data
      if (data?.text === 'Hello') throw new Error('simulated fork copy failure')
      return originalAddPart(...args)
    }

    try {
      assert.throws(
        () => manager.forkSession(source.id),
        /simulated fork copy failure/
      )
    } finally {
      manager.store.addPart = originalAddPart
    }

    const sessions = manager.listSessions({ limit: 1000 })
    assert.strictEqual(sessions.length, before)
    assert.strictEqual(sessions.some(session => session.title === 'Fork Rollback Source (fork)'), false)
  })

  it('preserves fork lineage and message metadata', () => {
    const source = manager.createSession({ title: 'Fork Metadata Source' })
    const first = manager.store.addMessage({
      sessionId: source.id,
      role: 'user',
      metadata: { trace: 'root' },
    })
    manager.addTextPart(first.id, source.id, 'first')
    const second = manager.store.addMessage({
      sessionId: source.id,
      role: 'assistant',
      parentMessageId: first.id,
      error: { message: 'kept' },
      metadata: { trace: 'child' },
    })
    manager.addTextPart(second.id, source.id, 'second')

    const forked = manager.forkSession(source.id)
    const messages = manager.getMessages(forked.id)

    assert.strictEqual(forked.parentId, source.id)
    assert.strictEqual(forked.metadata.forkedFrom, source.id)
    assert.deepStrictEqual(messages[0].metadata, { trace: 'root' })
    assert.deepStrictEqual(messages[1].error, { message: 'kept' })
    assert.deepStrictEqual(messages[1].metadata, { trace: 'child' })
    assert.strictEqual(messages[1].parentMessageId, messages[0].id)
  })

  it('copies tool result artifacts and rewrites references when forking sessions', () => {
    const root = mkdtempSync(join(tmpdir(), 'session-artifact-fork-'))
    const artifactManager = new SessionManager({
      dataDir: join(root, 'data'),
      cwd: join(root, 'workspace'),
    }).init()

    try {
      const source = artifactManager.createSession({ title: 'Artifact Source' })
      const fixture = createArtifactBackedToolResult(artifactManager, source)
      const forked = artifactManager.forkSession(source.id)
      const targetDir = toolResultSessionDir(artifactManager.cwd, forked.id)
      const targetFile = join(targetDir, fixture.artifactName)
      const targetDisplay = relative(artifactManager.cwd, targetFile).replace(/\\/g, '/')

      assert.ok(existsSync(targetFile))
      assert.strictEqual(readFileSync(targetFile, 'utf-8'), 'complete persisted content')

      const messages = artifactManager.getMessages(forked.id)
      assert.ok(messages[0].parts[0].data.output.includes(targetDisplay))
      assert.ok(!messages[0].parts[0].data.output.includes(fixture.displayPath))

      const manifest = JSON.parse(readFileSync(join(targetDir, 'manifest.json'), 'utf-8'))
      assert.strictEqual(manifest.records[0].displayPath, targetDisplay)
      assert.ok(manifest.records[0].replacement.includes(targetDisplay))
    } finally {
      artifactManager.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('removes tool result artifacts when deleting sessions', () => {
    const root = mkdtempSync(join(tmpdir(), 'session-artifact-delete-'))
    const artifactManager = new SessionManager({
      dataDir: join(root, 'data'),
      cwd: join(root, 'workspace'),
    }).init()

    try {
      const session = artifactManager.createSession({ title: 'Artifact Delete' })
      const fixture = createArtifactBackedToolResult(artifactManager, session)
      assert.ok(existsSync(fixture.filePath))

      artifactManager.deleteSession(session.id)

      assert.strictEqual(artifactManager.store.getSession(session.id), null)
      assert.strictEqual(existsSync(fixture.dir), false)
    } finally {
      artifactManager.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('cleans stale orphan tool result artifacts while preserving active sessions', () => {
    const root = mkdtempSync(join(tmpdir(), 'session-artifact-cleanup-'))
    const artifactManager = new SessionManager({
      dataDir: join(root, 'data'),
      cwd: join(root, 'workspace'),
    }).init()

    try {
      const active = artifactManager.createSession({ title: 'Artifact Active' })
      const fixture = createArtifactBackedToolResult(artifactManager, active)
      const orphanDir = toolResultSessionDir(artifactManager.cwd, 'orphan-session')
      mkdirSync(orphanDir, { recursive: true })
      writeFileSync(join(orphanDir, 'old.txt'), 'orphaned content', 'utf-8')

      const summary = artifactManager.cleanupToolResultArtifacts({
        orphanGraceDays: 0,
        now: Date.now() + 1_000,
      })

      assert.strictEqual(summary.removed, 1)
      assert.strictEqual(summary.skippedActive, 1)
      assert.strictEqual(existsSync(orphanDir), false)
      assert.strictEqual(existsSync(fixture.filePath), true)
    } finally {
      artifactManager.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps fresh orphan tool result artifacts inside the retention grace period', () => {
    const root = mkdtempSync(join(tmpdir(), 'session-artifact-cleanup-fresh-'))
    const artifactManager = new SessionManager({
      dataDir: join(root, 'data'),
      cwd: join(root, 'workspace'),
    }).init()

    try {
      const orphanDir = toolResultSessionDir(artifactManager.cwd, 'fresh-orphan-session')
      mkdirSync(orphanDir, { recursive: true })
      writeFileSync(join(orphanDir, 'fresh.txt'), 'fresh orphaned content', 'utf-8')

      const summary = artifactManager.cleanupToolResultArtifacts({
        orphanGraceDays: 7,
        now: Date.now(),
      })

      assert.strictEqual(summary.removed, 0)
      assert.strictEqual(summary.skippedFresh, 1)
      assert.strictEqual(existsSync(orphanDir), true)
    } finally {
      artifactManager.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('添加用户消息', () => {
    const session = manager.createSession()
    const msg = manager.addUserMessage(session.id, { text: 'Test message' })
    assert.ok(msg.id)
    assert.strictEqual(msg.role, 'user')
  })

  it('添加文本部件', () => {
    const session = manager.createSession()
    const msg = manager.addAssistantMessage(session.id, {})

    const part = manager.addTextPart(msg.id, session.id, 'Hello!')
    assert.ok(part.id)
    assert.strictEqual(part.type, 'text')
    assert.strictEqual(part.data.text, 'Hello!')
  })

  it('添加工具调用部件', () => {
    const session = manager.createSession()
    const msg = manager.addAssistantMessage(session.id, {})

    const part = manager.addToolUsePart(msg.id, session.id, {
      toolName: 'bash',
      input: { command: 'ls' },
    })
    assert.ok(part.id)
    assert.strictEqual(part.type, 'tool_use')
    assert.strictEqual(part.data.toolName, 'bash')
  })

  it('导出会话', async () => {
    const session = manager.createSession({ title: 'Export Test' })
    manager.addUserMessage(session.id, { text: 'Hello' })

    const exported = await manager.exportSession(session.id)
    assert.ok(exported)
    assert.ok(exported.session)
    assert.ok(exported.messages)
    assert.strictEqual(exported.session.title, 'Export Test')
  })

  it('导入会话', async () => {
    const source = manager.createSession({ title: 'Import Source' })
    manager.addUserMessage(source.id, { text: 'Test' })

    const exported = await manager.exportSession(source.id)
    const imported = await manager.importSession(exported)

    assert.ok(imported)
    assert.ok(imported.id !== source.id)
    assert.ok(imported.title.includes('imported'))

    const messages = manager.getMessages(imported.id)
    assert.strictEqual(messages.length, 1)
  })

  it('exports and imports tool result artifacts with rewritten references', async () => {
    const root = mkdtempSync(join(tmpdir(), 'session-artifact-import-'))
    const artifactManager = new SessionManager({
      dataDir: join(root, 'data'),
      cwd: join(root, 'workspace'),
    }).init()

    try {
      const source = artifactManager.createSession({ title: 'Artifact Export' })
      const fixture = createArtifactBackedToolResult(artifactManager, source)
      const exported = await artifactManager.exportSession(source.id)
      assert.ok(exported.toolResults)
      assert.ok(exported.toolResults.files.some(file => file.path === fixture.artifactName))

      const imported = await artifactManager.importSession(exported)
      const targetDir = toolResultSessionDir(artifactManager.cwd, imported.id)
      const targetFile = join(targetDir, fixture.artifactName)
      const targetDisplay = relative(artifactManager.cwd, targetFile).replace(/\\/g, '/')

      assert.ok(existsSync(targetFile))
      assert.strictEqual(readFileSync(targetFile, 'utf-8'), 'complete persisted content')

      const messages = artifactManager.getMessages(imported.id)
      assert.ok(messages[0].parts[0].data.output.includes(targetDisplay))
      assert.ok(!messages[0].parts[0].data.output.includes(fixture.displayPath))

      const manifest = JSON.parse(readFileSync(join(targetDir, 'manifest.json'), 'utf-8'))
      assert.strictEqual(manifest.records[0].displayPath, targetDisplay)
      assert.ok(manifest.records[0].replacement.includes(targetDisplay))
    } finally {
      artifactManager.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('exports and imports full recoverable session state', async () => {
    const parent = manager.createSession({ title: 'Original Parent' })
    const archivedAt = Date.now() - 1000
    const source = manager.store.createSession({
      title: 'Rich Export Source',
      directory: manager.cwd,
      parentId: parent.id,
      contextFrom: 'source-context-message',
      permission: { mode: 'acceptEdits' },
      metadata: { purpose: 'backup' },
      summary: { additions: 2, deletions: 1, files: 3 },
      timeArchived: archivedAt,
    })
    const message = manager.addUserMessage(source.id, { text: 'stateful' })
    manager.store.addFileHistory(source.id, {
      messageId: message.id,
      filePath: '/tmp/example.txt',
      action: 'edit',
      contentHash: 'abc123',
      size: 42,
      metadata: { tool: 'FileEdit' },
      timestamp: archivedAt + 1,
    })
    manager.store.addTodo(source.id, {
      content: 'ship restore path',
      status: 'done',
      priority: 'high',
      position: 7,
      timeCreated: archivedAt + 2,
      timeUpdated: archivedAt + 3,
    })
    manager.store.addWorktree(source.id, {
      path: '/tmp/worktree',
      branch: 'feature/restore',
      metadata: { clean: true },
      createdAt: archivedAt + 4,
    })

    const exported = await manager.exportSession(source.id)
    assert.strictEqual(exported.fileHistory.length, 1)
    assert.strictEqual(exported.todos.length, 1)
    assert.strictEqual(exported.worktrees.length, 1)

    const imported = await manager.importSession(exported)
    const importedMessages = manager.getMessages(imported.id)
    const importedHistory = manager.store.getFileHistory(imported.id)
    const importedTodos = manager.store.getTodos(imported.id)
    const importedWorktrees = manager.store.getWorktrees(imported.id)

    assert.deepStrictEqual(imported.permission, { mode: 'acceptEdits' })
    assert.deepStrictEqual(imported.summary, { additions: 2, deletions: 1, files: 3 })
    assert.strictEqual(imported.time.archived, archivedAt)
    assert.strictEqual(imported.metadata.purpose, 'backup')
    assert.strictEqual(imported.metadata.importedFrom, source.id)
    assert.strictEqual(imported.metadata.importedParentId, parent.id)
    assert.strictEqual(imported.metadata.importedContextFrom, 'source-context-message')
    assert.strictEqual(imported.parentId, null)
    assert.strictEqual(imported.contextFrom, null)
    assert.strictEqual(importedHistory[0].messageId, importedMessages[0].id)
    assert.deepStrictEqual(importedHistory[0].metadata, { tool: 'FileEdit' })
    assert.strictEqual(importedTodos[0].content, 'ship restore path')
    assert.strictEqual(importedTodos[0].status, 'done')
    assert.strictEqual(importedTodos[0].priority, 'high')
    assert.strictEqual(importedTodos[0].position, 7)
    assert.strictEqual(importedWorktrees[0].path, '/tmp/worktree')
    assert.strictEqual(importedWorktrees[0].branch, 'feature/restore')
    assert.deepStrictEqual(importedWorktrees[0].metadata, { clean: true })
  })

  it('rejects malformed session import JSON with a diagnostic', async () => {
    await assert.rejects(
      () => manager.importSession('{bad json'),
      /Failed to parse session import JSON at <string>/
    )
  })

  it('rejects invalid session imports before creating a session', async () => {
    const before = manager.listSessions({ limit: 1000 }).length

    await assert.rejects(
      () => manager.importSession({ session: { title: 'Broken' }, messages: [{ role: 'user' }] }),
      /Session import message 0\.parts must be an array/
    )

    assert.strictEqual(manager.listSessions({ limit: 1000 }).length, before)
  })

  it('rejects invalid session side-table imports before creating a session', async () => {
    const before = manager.listSessions({ limit: 1000 }).length

    await assert.rejects(
      () => manager.importSession({
        session: { title: 'Broken Side Table' },
        messages: [],
        fileHistory: [{ action: 'edit' }],
      }),
      /Session import data\.fileHistory\[0\]\.filePath must be a non-empty string/
    )

    await assert.rejects(
      () => manager.importSession({
        session: { title: 'Broken Worktree' },
        messages: [],
        worktrees: [{ branch: 'main' }],
      }),
      /Session import data\.worktrees\[0\]\.path must be a non-empty string/
    )

    assert.strictEqual(manager.listSessions({ limit: 1000 }).length, before)
  })

  it('rolls back session imports when persistence fails inside the transaction', async () => {
    const before = manager.listSessions({ limit: 1000 }).length
    const circular = {}
    circular.self = circular

    await assert.rejects(
      () => manager.importSession({
        session: { id: 'source-session', title: 'Rollback Source' },
        messages: [{
          id: 'source-message',
          role: 'user',
          parts: [{ type: 'text', data: circular }],
        }],
      }),
      /circular structure/i
    )

    assert.strictEqual(manager.listSessions({ limit: 1000 }).length, before)
  })

  it('reports malformed session import files with the file path', async () => {
    const filePath = join(tempDir, 'bad-import.json')
    writeFileSync(filePath, '{bad json')

    await assert.rejects(
      () => manager.importFromFile(filePath),
      /Failed to parse session import JSON at .*bad-import\.json/
    )
  })
})

describe('ContextCompactor', () => {
  it('计算可用 token', () => {
    const compactor = new ContextCompactor()
    const usable = compactor.getUsableTokens({ contextWindow: 128000, maxOutputTokens: 8192 })
    assert.ok(usable > 0)
    assert.ok(usable < 128000)
  })

  it('计算 token 数量', () => {
    const compactor = new ContextCompactor()
    const count = compactor.getTokenCount({ input: 1000, output: 500, cacheRead: 200, cacheWrite: 100 })
    assert.strictEqual(count, 1800)
  })

  it('检测溢�', () => {
    const compactor = new ContextCompactor({ config: { reserved: 1000 } })
    const model = { contextWindow: 10000, maxOutputTokens: 1000 }

    // usable = 10000 - 1000 - 1000 = 8000
    // 未溢�
    assert.strictEqual(compactor.isOverflow({ input: 1000 }, model), false)

    // 溢出
    assert.strictEqual(compactor.isOverflow({ input: 9000 }, model), true)
  })

  it('获取压力级别', () => {
    const compactor = new ContextCompactor({ config: { reserved: 1000 } })
    const model = { contextWindow: 10000, maxOutputTokens: 1000 }

    // usable = 8000
    // ratio: 1000/8000 = 0.125 �?LOW
    assert.strictEqual(compactor.getPressureLevel({ input: 1000 }, model), PressureLevel.LOW)
    // ratio: 5000/8000 = 0.625 �?MEDIUM
    assert.strictEqual(compactor.getPressureLevel({ input: 5000 }, model), PressureLevel.MEDIUM)
    // ratio: 7000/8000 = 0.875 �?CRITICAL (>= 0.85)
    assert.strictEqual(compactor.getPressureLevel({ input: 7000 }, model), PressureLevel.CRITICAL)
    // ratio: 9000/8000 = 1.125 �?CRITICAL
    assert.strictEqual(compactor.getPressureLevel({ input: 9000 }, model), PressureLevel.CRITICAL)
  })

  it('选择消息范围', () => {
    const compactor = new ContextCompactor({ config: { tailTurns: 2 } })
    const messages = [
      { id: 'm1', role: 'user' },
      { id: 'm2', role: 'assistant' },
      { id: 'm3', role: 'user' },
      { id: 'm4', role: 'assistant' },
      { id: 'm5', role: 'user' },
      { id: 'm6', role: 'assistant' },
    ]

    // userTurns: m1(0), m3(2), m5(4)
    // keepFrom = userTurns[3-2].index = userTurns[1].index = 2
    // head = messages[0..1] = [m1, m2]
    // tailStartId = m3
    const { head, tailStartId } = compactor.selectMessages(messages, {})
    assert.strictEqual(head.length, 2)
    assert.strictEqual(tailStartId, 'm3')
  })

  it('简单摘要生�', () => {
    const compactor = new ContextCompactor()
    const messages = [
      { role: 'user', parts: [{ type: 'text', data: { text: 'Hello' } }] },
      { role: 'assistant', parts: [{ type: 'text', data: { text: 'Hi!' } }] },
    ]

    const summary = compactor._generateSimpleSummary(messages)
    assert.ok(summary.includes('1 user messages'))
    assert.ok(summary.includes('1 assistant responses'))
  })

  it('更新配置', () => {
    const compactor = new ContextCompactor()
    compactor.updateConfig({ auto: false, reserved: 5000 })
    assert.strictEqual(compactor.config.auto, false)
    assert.strictEqual(compactor.config.reserved, 5000)
  })
})
