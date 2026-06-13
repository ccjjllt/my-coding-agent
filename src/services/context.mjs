// ============================================================
// 妯″潡 6: Context 绠＄悊 鈥?娑堟伅鍘嗗彶 + 鑷姩鍘嬬缉
// ============================================================

import { estimateMessagesTokens as sharedEstimateMessagesTokens } from '../query/tokenCounter.mjs'

export function estimateMessagesTokens(messages) {
  return sharedEstimateMessagesTokens(messages)
}

/**
 * 鑷姩鍘嬬缉娑堟伅鍘嗗彶
 * 褰撴帴杩戜笂涓嬫枃绐楀彛闄愬埗鏃讹紝灏嗘棭鏈熷璇濆帇缂╀负鎽樿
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
   * 鑾峰彇褰撳墠 token 浣跨敤鎯呭喌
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
