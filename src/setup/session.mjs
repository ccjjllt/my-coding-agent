// ============================================================
// 会话管理 — 会话 ID、状态、生命周期
// ============================================================

import { randomUUID } from 'crypto'

/**
 * 创建会话 ID
 * @returns {string} 8 字符 hex ID
 */
export function createSessionId() {
  return randomUUID().replace(/-/g, '').slice(0, 8)
}

/**
 * 会话状态
 */
export class Session {
  constructor(options = {}) {
    this.id = options.sessionId || createSessionId()
    this.startTime = Date.now()
    this.cwd = options.cwd || process.cwd()
    this.model = options.model
    this.providerKey = options.providerKey
    this.permissionMode = options.permissionMode || 'default'

    // 统计
    this.turnCount = 0
    this.totalInputTokens = 0
    this.totalOutputTokens = 0
    this.totalToolCalls = 0
    this.totalErrors = 0

    // 状态
    this.isActive = true
    this.isPaused = false
  }

  /**
   * 记录一轮对话
   */
  recordTurn(inputTokens = 0, outputTokens = 0, toolCalls = 0) {
    this.turnCount++
    this.totalInputTokens += inputTokens
    this.totalOutputTokens += outputTokens
    this.totalToolCalls += toolCalls
  }

  /**
   * 记录错误
   */
  recordError() {
    this.totalErrors++
  }

  /**
   * 获取运行时间（秒）
   */
  getUptime() {
    return (Date.now() - this.startTime) / 1000
  }

  /**
   * 获取状态摘要
   */
  getSummary() {
    return {
      id: this.id,
      uptime: this.getUptime(),
      turns: this.turnCount,
      inputTokens: this.totalInputTokens,
      outputTokens: this.totalOutputTokens,
      toolCalls: this.totalToolCalls,
      errors: this.totalErrors,
      model: this.model,
      provider: this.providerKey,
      permissionMode: this.permissionMode,
    }
  }

  /**
   * 结束会话
   */
  end() {
    this.isActive = false
    this.endTime = Date.now()
  }
}

/**
 * 全局会话实例
 * @type {Session|null}
 */
let currentSession = null

/**
 * 获取当前会话
 * @returns {Session|null}
 */
export function getCurrentSession() {
  return currentSession
}

/**
 * 创建新会话
 * @param {object} options
 * @returns {Session}
 */
export function createSession(options) {
  if (currentSession?.isActive) {
    currentSession.end()
  }
  currentSession = new Session(options)
  return currentSession
}

/**
 * 结束当前会话
 */
export function endCurrentSession() {
  if (currentSession) {
    currentSession.end()
    currentSession = null
  }
}
