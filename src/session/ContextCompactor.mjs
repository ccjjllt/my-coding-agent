import { estimateTokens } from '../query/tokenCounter.mjs'

// ============================================================
// ContextCompactor 锟?涓婁笅鏂囩獥鍙ｅ帇缂╃锟?// 婧㈠嚭妫€娴嬨€佽嚜锟?鎵嬪姩鍘嬬缉銆佸伐鍏疯緭鍑鸿锟?// ============================================================

/**
 * 榛樿閰嶇疆
 */
const DEFAULT_CONFIG = {
  auto: true,           // 鑷姩鍘嬬缉
  prune: true,          // 瑁佸壀鏃у伐鍏疯緭锟?
  reserved: 10000,      // 鍘嬬缉缂撳啿锟?token 锟?
  tailTurns: 2,         // 淇濈暀鏈€锟?N 杞锟?
  maxPreserveTokens: 8000,  // 鏈€澶т繚锟?token 锟?
  minPreserveTokens: 2000,  // 鏈€灏忎繚鐣?token 鏁?
}

/**
 * 鍘嬪姏绾у埆
 * @enum {number}
 */
export const PressureLevel = {
  LOW: 0,      // < 50% 浣跨敤
  MEDIUM: 1,   // 50-70% 浣跨敤
  HIGH: 2,     // 70-85% 浣跨敤
  CRITICAL: 3, // > 85% 浣跨敤
}

/**
 * 涓婁笅鏂囧帇缂╁櫒
 * - 妫€娴嬩笂涓嬫枃婧㈠嚭
 * - 鑷姩/鎵嬪姩鍘嬬缉鍘嗗彶娑堟伅
 * - 瑁佸壀鏃х殑宸ュ叿杈撳嚭
 */
export class ContextCompactor {
  /**
   * @param {object} options
   * @param {object} [options.config] - 鍘嬬缉閰嶇疆
   * @param {object} [options.sessionManager] - 浼氳瘽绠＄悊
   * @param {object} [options.queryEngine] - 鏌ヨ寮曟搸锛堢敤浜庣敓鎴愭憳瑕侊級
   */
  constructor(options = {}) {
    this.config = { ...DEFAULT_CONFIG, ...options.config }
    this.sessionManager = options.sessionManager
    this.queryEngine = options.queryEngine
  }

  /**
   * 璁＄畻鍙敤 token 鏁伴噺
   * @param {object} model - 妯″瀷淇℃伅 { contextWindow, maxOutputTokens }
   * @returns {number} 鍙敤 token 锟?   */
  getUsableTokens(model) {
    const context = model.contextWindow || 128000
    const maxOutput = model.maxOutputTokens || 8192
    const outputReserve = Math.min(maxOutput, 20000)
    return Math.max(0, context - outputReserve - this.config.reserved)
  }

  /**
   * 璁＄畻褰撳墠 token 浣跨敤
   * @param {object} tokens - { input, output, cacheRead, cacheWrite }
   * @returns {number} 锟?token 锟?   */
  getTokenCount(tokens) {
    if (!tokens) return 0
    return (tokens.input || 0) + (tokens.output || 0) + (tokens.cacheRead || 0) + (tokens.cacheWrite || 0)
  }

  /**
   * 妫€娴嬫槸鍚︽孩
   * @param {object} tokens - 褰撳墠 token 缁熻
   * @param {object} model - 妯″瀷淇℃伅
   * @returns {boolean} 鏄惁婧㈠嚭
   */
  isOverflow(tokens, model) {
    if (!this.config.auto) return false
    const usable = this.getUsableTokens(model)
    if (usable === 0) return false
    return this.getTokenCount(tokens) >= usable
  }

  /**
   * 鑾峰彇鍘嬪姏绾у埆
   * @param {object} tokens - 褰撳墠 token 缁熻
   * @param {object} model - 妯″瀷淇℃伅
   * @returns {number} 鍘嬪姏绾у埆 (0-3)
   */
  getPressureLevel(tokens, model) {
    if (!this.config.auto) return PressureLevel.LOW
    const usable = this.getUsableTokens(model)
    if (usable === 0) return PressureLevel.LOW

    const count = this.getTokenCount(tokens)
    const ratio = count / usable

    if (ratio < 0.50) return PressureLevel.LOW
    if (ratio < 0.70) return PressureLevel.MEDIUM
    if (ratio < 0.85) return PressureLevel.HIGH
    return PressureLevel.CRITICAL
  }

  /**
   * 閫夋嫨瑕佸帇缂╃殑娑堟伅鑼冨洿
   * 淇濈暀鏈€锟?N 杞璇濓紝鍘嬬缉鍏朵綑閮ㄥ垎
   * @param {Array} messages - 娑堟伅鍒楄〃
   * @param {object} model - 妯″瀷淇℃伅
   * @returns {{ head: Array, tailStartId: string|null }} 鍒嗗壊锟?   */
  selectMessages(messages, model) {
    const tailTurns = this.config.tailTurns
    if (tailTurns <= 0) return { head: messages, tailStartId: null }

    // 鎵惧埌鐢ㄦ埛娑堟伅鐨勮疆锟?
    const userTurns = []
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role === 'user' && !messages[i].parts?.some(p => p.type === 'compaction')) {
        userTurns.push({ index: i, id: messages[i].id })
      }
    }

    if (userTurns.length <= tailTurns) {
      return { head: messages, tailStartId: null }
    }

    // 淇濈暀鏈€锟?N 锟?
    const keepFrom = userTurns[userTurns.length - tailTurns].index
    if (keepFrom === 0) {
      return { head: messages, tailStartId: null }
    }

    return {
      head: messages.slice(0, keepFrom),
      tailStartId: messages[keepFrom].id,
    }
  }

  /**
   * 鎵ц鍘嬬缉
   * @param {string} sessionId - 浼氳瘽 ID
   * @param {object} model - 妯″瀷淇℃伅
   * @param {object} [options] - 閫夐」
   * @returns {Promise<object>} 鍘嬬缉缁撴灉
   */
  async compact(sessionId, model, options = {}) {
    if (!this.sessionManager) {
      throw new Error('SessionManager required for compaction')
    }

    const messages = this.sessionManager.getMessages(sessionId)
    if (messages.length === 0) {
      return { success: false, reason: 'No messages to compact' }
    }

    const { head, tailStartId } = this.selectMessages(messages, model)

    // 鐢熸垚鎽樿
    let summary = ''
    if (this.queryEngine) {
      summary = await this._generateSummary(head, model)
    } else {
      summary = this._generateSimpleSummary(head)
    }

    // 鍒涘缓鍘嬬缉鏍囪娑堟伅
    const summaryMsg = this.sessionManager.addAssistantMessage(sessionId, {
      agent: 'compaction',
      model: model?.id || 'unknown',
    })

    this.sessionManager.addCompactionPart(summaryMsg.id, sessionId, {
      summary,
      tailStartId,
    })

    // 瑁佸壀鏃у伐鍏疯緭锟?
    if (this.config.prune) {
      await this._prune(sessionId, messages)
    }

    return {
      success: true,
      summaryId: summaryMsg.id,
      messagesCompacted: head.length,
      tailStartId,
    }
  }

  /**
   * 鐢熸垚鍘嬬缉鎽樿锛堜娇锟?LLM锟?   */
  async _generateSummary(messages, model) {
    const prompt = this._buildSummaryPrompt(messages)

    try {
      const result = await this.queryEngine.submitMessage(prompt, {
        system: 'You are a compaction agent. Summarize the conversation history concisely, focusing on: goals, key decisions, completed work, and remaining tasks.',
        maxTokens: 2000,
      })

      let summary = ''
      for await (const event of result) {
        if (event.type === 'text_delta') {
          summary += event.data.text
        }
      }
      return summary
    } catch {
      return this._generateSimpleSummary(messages)
    }
  }

  /**
   * 鐢熸垚绠€鍗曟憳瑕侊紙锟?LLM锟?   */
  _generateSimpleSummary(messages) {
    const parts = []
    let userCount = 0
    let assistantCount = 0
    const tools = new Set()

    for (const msg of messages) {
      if (msg.role === 'user') userCount++
      if (msg.role === 'assistant') assistantCount++
      for (const part of msg.parts || []) {
        if (part.type === 'tool_use') {
          tools.add(part.data?.toolName || 'unknown')
        }
      }
    }

    parts.push(`Conversation with ${userCount} user messages and ${assistantCount} assistant responses.`)
    if (tools.size > 0) {
      parts.push(`Tools used: ${[...tools].join(', ')}.`)
    }
    parts.push(`This is a compacted summary of the earlier conversation.`)

    return parts.join(' ')
  }

  /**
   * 鏋勫缓鎽樿鎻愮ず锟?   */
  _buildSummaryPrompt(messages) {
    const lines = []
    for (const msg of messages) {
      const role = msg.role === 'user' ? 'User' : 'Assistant'
      const textParts = (msg.parts || [])
        .filter(p => p.type === 'text')
        .map(p => p.data?.text || '')
        .join(' ')
      if (textParts) {
        lines.push(`${role}: ${textParts.slice(0, 500)}`)
      }
    }

    return `Summarize this conversation concisely:

${lines.join('\n')}

Focus on:
- What the user is trying to accomplish
- Key decisions and discoveries
- Work completed and remaining
- Relevant files and code`
  }

  /**
   * 瑁佸壀鏃х殑宸ュ叿杈撳嚭
   * 淇濈暀鏈€杩戠殑宸ュ叿杈撳嚭锛岃鍓緝鏃х殑
   */
  async _prune(sessionId, messages) {
    const PRUNE_PROTECT = 40000 // 淇濈暀鏈€杩戠殑宸ュ叿杈撳嚭 token 锟?
    const PRUNE_MINIMUM = 20000 // 鑷冲皯瑁佸壀杩欎箞锟?token 鎵嶆湁鎰忎箟

    let total = 0
    let pruned = 0
    const toPrune = []

    // 浠庡悗寰€鍓嶉亶鍘嗭紝璺宠繃鏈€杩戠殑杞
    const tailTurns = this.config.tailTurns
    let turnsSeen = 0

    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i]
      if (msg.role === 'user') {
        turnsSeen++
        if (turnsSeen >= tailTurns) break
      }

      for (const part of msg.parts || []) {
        if (part.type === 'tool_result' && part.data?.output) {
          const estimate = estimateTokens(part.data.output)
          total += estimate
          if (total > PRUNE_PROTECT) {
            pruned += estimate
            toPrune.push(part)
          }
        }
      }
    }

    if (pruned > PRUNE_MINIMUM) {
      for (const part of toPrune) {
        part.data._pruned = true
        part.data._prunedAt = Date.now()
        this.sessionManager.store.updatePart(part.id, part.data)
      }
    }
  }

  /**
   * 鏇存柊閰嶇疆
   */
  updateConfig(newConfig) {
    this.config = { ...this.config, ...newConfig }
  }
}
