// ============================================================
// SessionManager �?会话生命周期管理
// 创建、恢复、分叉、切换、归档、导�?导入
// ============================================================

import { SessionStore } from './SessionStore.mjs'
import { resolve, join, dirname } from 'path'
import { homedir } from 'os'
import { readFile, mkdir } from 'fs/promises'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { existsSync } from 'fs'

/**
 * 默认数据目录
 */
const DEFAULT_DATA_DIR = process.env.CHOVY_DATA_DIR || process.env.MIMOCODE_DATA_DIR || join(homedir(), '.chovy-code')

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
  if (data.session.title !== undefined && typeof data.session.title !== 'string') {
    throw new Error('Session import data.session.title must be a string')
  }
  if (data.session.id !== undefined && typeof data.session.id !== 'string') {
    throw new Error('Session import data.session.id must be a string')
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
 * 会话管理
   * - 创建/恢复/分叉会话
 * - 列出/搜索/归档会话
 * - 导出/导入会话
 */
export class SessionManager {
  /**
   * @param {object} options
   * @param {string} [options.dataDir] - 数据目录路径
   * @param {string} [options.cwd] - 当前工作目录
   */
  constructor(options = {}) {
    this.dataDir = options.dataDir || DEFAULT_DATA_DIR
    this.cwd = options.cwd || process.cwd()
    this.store = null
  }

  /**
   * 初始化管理器
   */
  init() {
    const dbPath = join(this.dataDir, 'data', 'sessions.db')
    this.store = new SessionStore(dbPath).init()
    return this
  }

  /**
   * 创建新会�?   */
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
   * 获取当前目录的最新会�?   */
  getLatestSession() {
    return this.store.getLatestSession(this.cwd)
  }

  /**
   * 恢复会话
   * @param {string} sessionId - 会话 ID（可选，不提供则恢复最新）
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
   * 分叉会话
   * 从现有会话创建独立副
   * @param {string} sourceSessionId - 源会�?ID
   * @param {string} [forkAtMessageId] - 在指定消息处分叉
   */
  forkSession(sourceSessionId, forkAtMessageId) {
    const sourceSession = this.store.getSession(sourceSessionId)
    if (!sourceSession) return null

    // 获取源会话的所有消�
    const sourceMessages = this.store.listMessagesWithParts(sourceSessionId)

    // 创建新会�
    const newSession = this.store.createSession({
      title: `${sourceSession.title} (fork)`,
      directory: sourceSession.directory,
      metadata: { forkedFrom: sourceSessionId },
    })

    // 复制消息（可选：在指定消息处截断�
    const idMap = new Map()
    for (const msg of sourceMessages) {
      if (forkAtMessageId && msg.id === forkAtMessageId) break

      const newMsg = this.store.addMessage({
        sessionId: newSession.id,
        role: msg.role,
        agent: msg.agent,
        model: msg.model,
        parentMessageId: msg.parentMessageId ? idMap.get(msg.parentMessageId) : null,
        tokens: msg.tokens,
        cost: msg.cost,
      })
      idMap.set(msg.id, newMsg.id)

      // 复制部件
      for (const part of msg.parts) {
        this.store.addPart({
          messageId: newMsg.id,
          sessionId: newSession.id,
          type: part.type,
          data: part.data,
        })
      }
    }

    return this.store.getSession(newSession.id)
  }

  /**
   * 列出会话
   */
  listSessions(options = {}) {
    const directory = options.directory || this.cwd
    const limit = options.limit || 50
    return this.store.listSessions(directory, limit)
  }

  /**
   * 列出所有会话（跨目录）
   */
  listAllSessions(limit = 100) {
    return this.store.listSessions(null, limit)
  }

  /**
   * 获取会话详情
   */
  getSession(sessionId) {
    return this.store.getSession(sessionId)
  }

  /**
   * 更新会话标题
   */
  setTitle(sessionId, title) {
    return this.store.updateSession(sessionId, { title })
  }

  /**
   * 归档会话
   */
  archiveSession(sessionId) {
    this.store.archiveSession(sessionId)
  }

  /**
   * 删除会话
   */
  deleteSession(sessionId) {
    this.store.deleteSession(sessionId)
  }

  /**
   * 获取会话消息（带部件�?   */
  getMessages(sessionId) {
    return this.store.listMessagesWithParts(sessionId)
  }

  /**
   * 添加用户消息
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
   * 添加助手消息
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
   * 添加文本部件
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
   * 添加工具调用部件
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
   * 添加工具结果部件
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
   * 添加压缩摘要部件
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
   * 更新消息 token 统计
   */
  updateMessageTokens(messageId, tokens, cost) {
    return this.store.updateMessage(messageId, { tokens, cost })
  }

  /**
   * 导出会话�?JSON
   */
  async exportSession(sessionId) {
    const session = this.store.getSession(sessionId)
    if (!session) return null

    const messages = this.store.listMessagesWithParts(sessionId)
    return {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      session,
      messages,
    }
  }

  /**
   * �?JSON 导入会话
   */
  async importSession(data) {
    if (typeof data === 'string') {
      data = parseSessionImportJSON(data, '<string>')
    }

    return this._importValidatedSession(data)
  }

  /**
   * 导出会话到文�?   */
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
   * 从文件导入会�?   */
  async importFromFile(filePath) {
    const content = await readFile(filePath, 'utf-8')
    return this.importSession(parseSessionImportJSON(content, filePath))
  }

  _importValidatedSession(data) {
    validateSessionImportData(data)

    let importedId = null
    this.store.transaction(() => {
      const newSession = this.store.createSession({
        title: `${data.session.title || 'Imported Session'} (imported)`,
        directory: this.cwd,
        metadata: { importedFrom: data.session.id || null, importedAt: Date.now() },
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
            data: part.data ?? {},
          })
        }
      }
    })

    return this.store.getSession(importedId)
  }

  /**
   * 关闭存储
   */
  close() {
    if (this.store) {
      this.store.close()
    }
  }
}
