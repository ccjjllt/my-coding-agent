// ============================================================
// SessionManager 锟?浼氳瘽鐢熷懡鍛ㄦ湡绠＄悊
// 鍒涘缓銆佹仮澶嶃€佸垎鍙夈€佸垏鎹€佸綊妗ｃ€佸锟?瀵煎叆
// ============================================================

import { SessionStore } from './SessionStore.mjs'
import { resolve, join, dirname } from 'path'
import { homedir } from 'os'
import { readFile, mkdir } from 'fs/promises'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { existsSync } from 'fs'
import {
  cleanupToolResultArtifactsSync,
  copyToolResultSessionArtifactsSync,
  exportToolResultSessionArtifacts,
  importToolResultSessionArtifacts,
  removeToolResultSessionArtifactsSync,
  rewriteToolResultSessionReferences,
} from '../services/tool-result-storage.mjs'

/**
 * 榛樿鏁版嵁鐩綍
 */
const DEFAULT_DATA_DIR = process.env.CHOVY_DATA_DIR || process.env.chovy_DATA_DIR || join(homedir(), '.chovy-code')

function parseSessionImportJSON(content, source) {
  try {
    return JSON.parse(content)
  } catch (err) {
    throw new Error(`Failed to parse session import JSON at ${source}: ${err.message}`)
  }
}

function assertPlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
}

function validateSessionImportData(data) {
  assertPlainObject(data, 'Session import data')
  assertPlainObject(data.session, 'Session import data.session')
  if (!Array.isArray(data.messages)) {
    throw new Error('Session import data.messages must be an array')
  }
  for (const key of ['fileHistory', 'todos', 'worktrees']) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      throw new Error(`Session import data.${key} must be an array`)
    }
  }
  if (data.toolResults !== undefined && data.toolResults !== null) {
    assertPlainObject(data.toolResults, 'Session import data.toolResults')
    if (!Array.isArray(data.toolResults.files)) {
      throw new Error('Session import data.toolResults.files must be an array')
    }
    for (const [index, item] of data.toolResults.files.entries()) {
      assertPlainObject(item, `Session import data.toolResults.files[${index}]`)
      if (typeof item.path !== 'string' || item.path.length === 0) {
        throw new Error(`Session import data.toolResults.files[${index}].path must be a non-empty string`)
      }
      if (typeof item.content !== 'string') {
        throw new Error(`Session import data.toolResults.files[${index}].content must be a string`)
      }
    }
  }
  for (const [index, item] of (data.fileHistory || []).entries()) {
    assertPlainObject(item, `Session import data.fileHistory[${index}]`)
    if (typeof item.filePath !== 'string' || item.filePath.length === 0) {
      throw new Error(`Session import data.fileHistory[${index}].filePath must be a non-empty string`)
    }
    if (typeof item.action !== 'string' || item.action.length === 0) {
      throw new Error(`Session import data.fileHistory[${index}].action must be a non-empty string`)
    }
  }
  for (const [index, item] of (data.todos || []).entries()) {
    assertPlainObject(item, `Session import data.todos[${index}]`)
    if (typeof item.content !== 'string' || item.content.length === 0) {
      throw new Error(`Session import data.todos[${index}].content must be a non-empty string`)
    }
  }
  for (const [index, item] of (data.worktrees || []).entries()) {
    assertPlainObject(item, `Session import data.worktrees[${index}]`)
    if (typeof item.path !== 'string' || item.path.length === 0) {
      throw new Error(`Session import data.worktrees[${index}].path must be a non-empty string`)
    }
  }
  if (data.session.title !== undefined && typeof data.session.title !== 'string') {
    throw new Error('Session import data.session.title must be a string')
  }
  if (data.session.id !== undefined && typeof data.session.id !== 'string') {
    throw new Error('Session import data.session.id must be a string')
  }
  if (data.session.permission !== undefined && data.session.permission !== null) {
    assertPlainObject(data.session.permission, 'Session import data.session.permission')
  }
  if (data.session.metadata !== undefined && data.session.metadata !== null) {
    assertPlainObject(data.session.metadata, 'Session import data.session.metadata')
  }
  if (data.session.summary !== undefined && data.session.summary !== null) {
    assertPlainObject(data.session.summary, 'Session import data.session.summary')
  }

  for (const [index, msg] of data.messages.entries()) {
    assertPlainObject(msg, `Session import message ${index}`)
    if (typeof msg.role !== 'string' || msg.role.length === 0) {
      throw new Error(`Session import message ${index}.role must be a non-empty string`)
    }
    if (!Array.isArray(msg.parts)) {
      throw new Error(`Session import message ${index}.parts must be an array`)
    }
    if (msg.id !== undefined && typeof msg.id !== 'string') {
      throw new Error(`Session import message ${index}.id must be a string`)
    }
    if (msg.parentMessageId !== undefined && msg.parentMessageId !== null && typeof msg.parentMessageId !== 'string') {
      throw new Error(`Session import message ${index}.parentMessageId must be a string or null`)
    }
    if (msg.tokens !== undefined && (msg.tokens === null || typeof msg.tokens !== 'object' || Array.isArray(msg.tokens))) {
      throw new Error(`Session import message ${index}.tokens must be an object`)
    }

    for (const [partIndex, part] of msg.parts.entries()) {
      assertPlainObject(part, `Session import message ${index}.parts[${partIndex}]`)
      if (typeof part.type !== 'string' || part.type.length === 0) {
        throw new Error(`Session import message ${index}.parts[${partIndex}].type must be a non-empty string`)
      }
    }
  }
}

/**
 * 浼氳瘽绠＄悊
   * - 鍒涘缓/鎭㈠/鍒嗗弶浼氳瘽
 * - 鍒楀嚭/鎼滅储/褰掓。浼氳瘽
 * - 瀵煎嚭/瀵煎叆浼氳瘽
 */
export class SessionManager {
  /**
   * @param {object} options
   * @param {string} [options.dataDir] - 鏁版嵁鐩綍璺緞
   * @param {string} [options.cwd] - 褰撳墠宸ヤ綔鐩綍
   */
  constructor(options = {}) {
    this.dataDir = options.dataDir || DEFAULT_DATA_DIR
    this.cwd = options.cwd || process.cwd()
    this.toolResultRetention = options.toolResultRetention || {}
    this.store = null
  }

  /**
   * 鍒濆鍖栫鐞嗗櫒
   */
  init() {
    const dbPath = join(this.dataDir, 'data', 'sessions.db')
    this.store = new SessionStore(dbPath).init()
    this.cleanupToolResultArtifacts(this.toolResultRetention)
    return this
  }

  /**
   * 鍒涘缓鏂颁細锟?   */
  createSession(options = {}) {
    return this.store.createSession({
      title: options.title,
      directory: this.cwd,
      parentId: options.parentId,
      contextFrom: options.contextFrom,
      permission: options.permission,
      metadata: options.metadata,
    })
  }

  /**
   * 鑾峰彇褰撳墠鐩綍鐨勬渶鏂颁細锟?   */
  getLatestSession() {
    return this.store.getLatestSession(this.cwd)
  }

  /**
   * 鎭㈠浼氳瘽
   * @param {string} sessionId - 浼氳瘽 ID锛堝彲閫夛紝涓嶆彁渚涘垯鎭㈠鏈€鏂帮級
   */
  resumeSession(sessionId) {
    if (sessionId) {
      const session = this.store.getSession(sessionId)
      if (!session) return null
      return session
    }
    return this.getLatestSession()
  }

  /**
   * 鍒嗗弶浼氳瘽
   * 浠庣幇鏈変細璇濆垱寤虹嫭绔嬪壇
   * @param {string} sourceSessionId - 婧愪細锟?ID
   * @param {string} [forkAtMessageId] - 鍦ㄦ寚瀹氭秷鎭鍒嗗弶
   */
  forkSession(sourceSessionId, forkAtMessageId) {
    const sourceSession = this.store.getSession(sourceSessionId)
    if (!sourceSession) return null

    // 鑾峰彇婧愪細璇濈殑鎵€鏈夋秷锟?
    const sourceMessages = this.store.listMessagesWithParts(sourceSessionId)
    let forkedId = null

    this.store.transaction(() => {
      const newSession = this.store.createSession({
        title: `${sourceSession.title} (fork)`,
        directory: sourceSession.directory,
        parentId: sourceSessionId,
        contextFrom: forkAtMessageId || null,
        metadata: { forkedFrom: sourceSessionId },
      })

      const idMap = new Map()
      for (const msg of sourceMessages) {
        if (forkAtMessageId && msg.id === forkAtMessageId) break

        const newMsg = this.store.addMessage({
          sessionId: newSession.id,
          role: msg.role,
          agent: msg.agent,
          model: msg.model,
          parentMessageId: msg.parentMessageId ? idMap.get(msg.parentMessageId) || null : null,
          tokens: msg.tokens,
          cost: msg.cost,
          error: msg.error,
          metadata: msg.metadata,
        })
        idMap.set(msg.id, newMsg.id)

        // 澶嶅埗閮ㄤ欢
        for (const part of msg.parts) {
          this.store.addPart({
            messageId: newMsg.id,
            sessionId: newSession.id,
            type: part.type,
            data: part.type === 'tool_result'
              ? rewriteToolResultSessionReferences(part.data, this.cwd, sourceSessionId, newSession.id)
              : part.data,
          })
        }
      }

      forkedId = newSession.id
    })

    try {
      copyToolResultSessionArtifactsSync(this.cwd, sourceSessionId, forkedId)
    } catch (error) {
      this.store.deleteSession(forkedId)
      removeToolResultSessionArtifactsSync(this.cwd, forkedId)
      throw error
    }

    return this.store.getSession(forkedId)
  }

  /**
   * 鍒楀嚭浼氳瘽
   */
  listSessions(options = {}) {
    const directory = options.directory || this.cwd
    const limit = options.limit || 50
    return this.store.listSessions(directory, limit)
  }

  /**
   * 鍒楀嚭鎵€鏈変細璇濓紙璺ㄧ洰褰曪級
   */
  listAllSessions(limit = 100) {
    return this.store.listSessions(null, limit)
  }

  /**
   * 鑾峰彇浼氳瘽璇︽儏
   */
  getSession(sessionId) {
    return this.store.getSession(sessionId)
  }

  /**
   * 鏇存柊浼氳瘽鏍囬
   */
  setTitle(sessionId, title) {
    return this.store.updateSession(sessionId, { title })
  }

  /**
   * 褰掓。浼氳瘽
   */
  archiveSession(sessionId) {
    this.store.archiveSession(sessionId)
  }

  /**
   * 鍒犻櫎浼氳瘽
   */
  deleteSession(sessionId) {
    this.store.deleteSession(sessionId)
    removeToolResultSessionArtifactsSync(this.cwd, sessionId)
  }

  cleanupToolResultArtifacts(options = {}) {
    return cleanupToolResultArtifactsSync(
      this.cwd,
      this.store.listSessionIds(),
      options,
    )
  }

  /**
   * 鑾峰彇浼氳瘽娑堟伅锛堝甫閮ㄤ欢锟?   */
  getMessages(sessionId) {
    return this.store.listMessagesWithParts(sessionId)
  }

  /**
   * 娣诲姞鐢ㄦ埛娑堟伅
   */
  addUserMessage(sessionId, { text, agent, model }) {
    const msg = this.store.addMessage({
      sessionId,
      role: 'user',
      agent,
      model,
    })
    if (text) {
      this.store.addPart({
        messageId: msg.id,
        sessionId,
        type: 'text',
        data: { text },
      })
    }
    return msg
  }

  /**
   * 娣诲姞鍔╂墜娑堟伅
   */
  addAssistantMessage(sessionId, { agent, model, tokens, cost }) {
    return this.store.addMessage({
      sessionId,
      role: 'assistant',
      agent,
      model,
      tokens,
      cost,
    })
  }

  /**
   * 娣诲姞鏂囨湰閮ㄤ欢
   */
  addTextPart(messageId, sessionId, text) {
    return this.store.addPart({
      messageId,
      sessionId,
      type: 'text',
      data: { text },
    })
  }

  /**
   * 娣诲姞宸ュ叿璋冪敤閮ㄤ欢
   */
  addToolUsePart(messageId, sessionId, { toolName, input }) {
    return this.store.addPart({
      messageId,
      sessionId,
      type: 'tool_use',
      data: { toolName, input, status: 'running' },
    })
  }

  /**
   * 娣诲姞宸ュ叿缁撴灉閮ㄤ欢
   */
  addToolResultPart(messageId, sessionId, { toolUseId, output, isError }) {
    return this.store.addPart({
      messageId,
      sessionId,
      type: 'tool_result',
      data: { toolUseId, output, isError },
    })
  }

  /**
   * 娣诲姞鍘嬬缉鎽樿閮ㄤ欢
   */
  addCompactionPart(messageId, sessionId, { summary, tailStartId }) {
    return this.store.addPart({
      messageId,
      sessionId,
      type: 'compaction',
      data: { summary, tailStartId },
    })
  }

  /**
   * 鏇存柊娑堟伅 token 缁熻
   */
  updateMessageTokens(messageId, tokens, cost) {
    return this.store.updateMessage(messageId, { tokens, cost })
  }

  /**
   * 瀵煎嚭浼氳瘽锟?JSON
   */
  async exportSession(sessionId) {
    const state = this.store.getSessionState(sessionId)
    if (!state) return null
    const toolResults = await exportToolResultSessionArtifacts(this.cwd, sessionId)
    return {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      session: state.session,
      messages: state.messages,
      fileHistory: state.fileHistory,
      todos: state.todos,
      worktrees: state.worktrees,
      ...(toolResults ? { toolResults } : {}),
    }
  }

  /**
   * 锟?JSON 瀵煎叆浼氳瘽
   */
  async importSession(data) {
    if (typeof data === 'string') {
      data = parseSessionImportJSON(data, '<string>')
    }

    return this._importValidatedSession(data)
  }

  /**
   * 瀵煎嚭浼氳瘽鍒版枃锟?   */
  async exportToFile(sessionId, filePath) {
    const data = await this.exportSession(sessionId)
    if (!data) return false

    const dir = filePath ? dirname(filePath) : join(this.dataDir, 'exports')
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true })
    }

   const outPath = filePath || join(dir, `session-${sessionId}-${Date.now()}.json`)
    await atomicWriteFile(outPath, JSON.stringify(data, null, 2), 'utf-8')
   return outPath
  }

  /**
   * 浠庢枃浠跺鍏ヤ細锟?   */
  async importFromFile(filePath) {
    const content = await readFile(filePath, 'utf-8')
    return this.importSession(parseSessionImportJSON(content, filePath))
  }

  async _importValidatedSession(data) {
    validateSessionImportData(data)

    let importedId = null
    const sourceSessionId = data.session.id || null
    this.store.transaction(() => {
      const metadata = {
        ...(data.session.metadata || {}),
        importedFrom: data.session.id || null,
        importedAt: Date.now(),
      }
      if (data.session.parentId) metadata.importedParentId = data.session.parentId
      if (data.session.contextFrom) metadata.importedContextFrom = data.session.contextFrom

      const newSession = this.store.createSession({
        title: `${data.session.title || 'Imported Session'} (imported)`,
        directory: this.cwd,
        permission: data.session.permission || null,
        summary: data.session.summary || null,
        timeArchived: data.session.time?.archived ?? null,
        metadata,
      })
      importedId = newSession.id

      const idMap = new Map()
      for (const msg of data.messages) {
        const newMsg = this.store.addMessage({
          sessionId: newSession.id,
          role: msg.role,
          agent: msg.agent,
          model: msg.model,
          parentMessageId: msg.parentMessageId ? idMap.get(msg.parentMessageId) || null : null,
          tokens: msg.tokens,
          cost: msg.cost,
          error: msg.error,
          metadata: msg.metadata,
        })
        if (msg.id) idMap.set(msg.id, newMsg.id)

        for (const part of msg.parts) {
          this.store.addPart({
            messageId: newMsg.id,
            sessionId: newSession.id,
            type: part.type,
            data: part.type === 'tool_result'
              ? rewriteToolResultSessionReferences(part.data ?? {}, this.cwd, sourceSessionId, newSession.id)
              : part.data ?? {},
          })
        }
      }

      for (const item of data.fileHistory || []) {
        this.store.addFileHistory(newSession.id, {
          messageId: item.messageId ? idMap.get(item.messageId) || null : null,
          filePath: item.filePath,
          action: item.action,
          contentHash: item.contentHash,
          size: item.size,
          timestamp: item.timestamp,
          metadata: item.metadata,
        })
      }

      for (const item of data.todos || []) {
        this.store.addTodo(newSession.id, {
          content: item.content,
          status: item.status,
          priority: item.priority,
          position: item.position,
          timeCreated: item.timeCreated ?? item.time_created,
          timeUpdated: item.timeUpdated ?? item.time_updated,
        })
      }

      for (const item of data.worktrees || []) {
        this.store.addWorktree(newSession.id, {
          path: item.path,
          branch: item.branch,
          createdAt: item.createdAt,
          metadata: item.metadata,
        })
      }
    })

    try {
      await importToolResultSessionArtifacts(this.cwd, importedId, data.toolResults, sourceSessionId)
    } catch (error) {
      this.store.deleteSession(importedId)
      removeToolResultSessionArtifactsSync(this.cwd, importedId)
      throw error
    }

    return this.store.getSession(importedId)
  }

  /**
   * 鍏抽棴瀛樺偍
   */
  close() {
    if (this.store) {
      this.store.close()
    }
  }
}
