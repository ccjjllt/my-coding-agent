// ============================================================
// 模块 6: Context 管理 — 消息历史 + 自动压缩
// ============================================================

import { c, box } from '../utils/ansi.mjs'

/**
 * 估算 token 数量
 * 英文 ≈ 1 token/4 chars，中文 ≈ 1 token/1.5 chars
 * 混合内容取折中值 1 token/2.5 chars
 */
function estimateTokens(text) {
  if (!text) return 0
  // 检测中文字符比例
  const chineseChars = (text.match(/[一-鿿]/g) || []).length
  const ratio = chineseChars / text.length
  // 中文多 → 每 token 更少字符；英文多 → 每 token 更多字符
  const charsPerToken = 1.5 + (1 - ratio) * 2.5 // 1.5 (纯中文) ~ 4.0 (纯英文)
  return Math.ceil(text.length / charsPerToken)
}

/**
 * 估算消息列表的 token 总量
 */
export function estimateMessagesTokens(messages) {
  let total = 0
  for (const msg of messages) {
    if (typeof msg.content === 'string') {
      total += estimateTokens(msg.content)
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text') total += estimateTokens(block.text)
        else if (block.type === 'tool_use') total += estimateTokens(JSON.stringify(block.input))
        else if (block.type === 'tool_result') total += estimateTokens(
          typeof block.content === 'string' ? block.content : JSON.stringify(block.content)
        )
      }
    }
    // system prompt overhead
    total += 10
  }
  return total
}

/**
 * 自动压缩消息历史
 * 当接近上下文窗口限制时，将早期对话压缩为摘要
 */
export class ContextManager {
  constructor(options = {}) {
    this.maxContextTokens = options.maxContextTokens || 120000
    this.compactThreshold = options.compactThreshold || 0.85
    this.preserveRecentTurns = options.preserveRecentTurns || 8
    this.messages = []
    this.compactSummary = null
  }

  addMessage(message) {
    this.messages.push(message)
  }

  addMessages(messages) {
    this.messages.push(...messages)
  }

  getMessages() {
    if (this.compactSummary) {
      return [
        { type: 'user', role: 'user', content: [{ type: 'text', text: `[Previous conversation summary]\n${this.compactSummary}` }] },
        ...this.messages,
      ]
    }
    return [...this.messages]
  }

  needsCompaction() {
    const totalTokens = estimateMessagesTokens(this.getMessages())
    return totalTokens > this.maxContextTokens * this.compactThreshold
  }

  /**
   * 获取当前 token 使用情况
   */
  getTokenUsage() {
    const used = estimateMessagesTokens(this.getMessages())
    const limit = this.maxContextTokens
    return { used, limit, percent: Math.round(used / limit * 100) }
  }

  async compact(summarizer) {
    if (this.messages.length <= this.preserveRecentTurns * 2) {
      return false
    }

    const keepCount = this.preserveRecentTurns * 2
    const toSummarize = this.messages.slice(0, -keepCount)
    const toKeep = this.messages.slice(-keepCount)

    try {
      const newSummary = await summarizer(toSummarize)
      this.compactSummary = this.compactSummary
        ? `${this.compactSummary}\n\n${newSummary}`
        : newSummary
      this.messages = toKeep
      return true
    } catch {
      return false
    }
  }

  clear() {
    this.messages = []
    this.compactSummary = null
  }

  get length() {
    return this.messages.length
  }
}
