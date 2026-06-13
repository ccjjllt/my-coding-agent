// ============================================================
// Session & Context 系统测试
// ============================================================

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { SessionStore } from './SessionStore.mjs'
import { SessionManager } from './SessionManager.mjs'
import { ContextCompactor, PressureLevel } from './ContextCompactor.mjs'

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
