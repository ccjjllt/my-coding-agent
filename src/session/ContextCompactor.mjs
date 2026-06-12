// ============================================================
// ContextCompactor �?上下文窗口压缩管�?// 溢出检测、自�?手动压缩、工具输出裁�?// ============================================================

/**
 * 默认配置
 */
const DEFAULT_CONFIG = {
  auto: true,           // 自动压缩
  prune: true,          // 裁剪旧工具输�?
  reserved: 10000,      // 压缩缓冲�?token �?
  tailTurns: 2,         // 保留最�?N 轮对�?
  maxPreserveTokens: 8000,  // 最大保�?token �?
  minPreserveTokens: 2000,  // 最小保留 token 数
}

/**
 * 压力级别
 * @enum {number}
 */
export const PressureLevel = {
  LOW: 0,      // < 50% 使用
  MEDIUM: 1,   // 50-70% 使用
  HIGH: 2,     // 70-85% 使用
  CRITICAL: 3, // > 85% 使用
}

/**
 * 上下文压缩器
 * - 检测上下文溢出
 * - 自动/手动压缩历史消息
 * - 裁剪旧的工具输出
 */
export class ContextCompactor {
  /**
   * @param {object} options
   * @param {object} [options.config] - 压缩配置
   * @param {object} [options.sessionManager] - 会话管理
   * @param {object} [options.queryEngine] - 查询引擎（用于生成摘要）
   */
  constructor(options = {}) {
    this.config = { ...DEFAULT_CONFIG, ...options.config }
    this.sessionManager = options.sessionManager
    this.queryEngine = options.queryEngine
  }

  /**
   * 计算可用 token 数量
   * @param {object} model - 模型信息 { contextWindow, maxOutputTokens }
   * @returns {number} 可用 token �?   */
  getUsableTokens(model) {
    const context = model.contextWindow || 128000
    const maxOutput = model.maxOutputTokens || 8192
    const outputReserve = Math.min(maxOutput, 20000)
    return Math.max(0, context - outputReserve - this.config.reserved)
  }

  /**
   * 计算当前 token 使用
   * @param {object} tokens - { input, output, cacheRead, cacheWrite }
   * @returns {number} �?token �?   */
  getTokenCount(tokens) {
    if (!tokens) return 0
    return (tokens.input || 0) + (tokens.output || 0) + (tokens.cacheRead || 0) + (tokens.cacheWrite || 0)
  }

  /**
   * 检测是否溢
   * @param {object} tokens - 当前 token 统计
   * @param {object} model - 模型信息
   * @returns {boolean} 是否溢出
   */
  isOverflow(tokens, model) {
    if (!this.config.auto) return false
    const usable = this.getUsableTokens(model)
    if (usable === 0) return false
    return this.getTokenCount(tokens) >= usable
  }

  /**
   * 获取压力级别
   * @param {object} tokens - 当前 token 统计
   * @param {object} model - 模型信息
   * @returns {number} 压力级别 (0-3)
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
   * 选择要压缩的消息范围
   * 保留最�?N 轮对话，压缩其余部分
   * @param {Array} messages - 消息列表
   * @param {object} model - 模型信息
   * @returns {{ head: Array, tailStartId: string|null }} 分割�?   */
  selectMessages(messages, model) {
    const tailTurns = this.config.tailTurns
    if (tailTurns <= 0) return { head: messages, tailStartId: null }

    // 找到用户消息的轮�
    const userTurns = []
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role === 'user' && !messages[i].parts?.some(p => p.type === 'compaction')) {
        userTurns.push({ index: i, id: messages[i].id })
      }
    }

    if (userTurns.length <= tailTurns) {
      return { head: messages, tailStartId: null }
    }

    // 保留最�?N �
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
   * 执行压缩
   * @param {string} sessionId - 会话 ID
   * @param {object} model - 模型信息
   * @param {object} [options] - 选项
   * @returns {Promise<object>} 压缩结果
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

    // 生成摘要
    let summary = ''
    if (this.queryEngine) {
      summary = await this._generateSummary(head, model)
    } else {
      summary = this._generateSimpleSummary(head)
    }

    // 创建压缩标记消息
    const summaryMsg = this.sessionManager.addAssistantMessage(sessionId, {
      agent: 'compaction',
      model: model?.id || 'unknown',
    })

    this.sessionManager.addCompactionPart(summaryMsg.id, sessionId, {
      summary,
      tailStartId,
    })

    // 裁剪旧工具输�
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
   * 生成压缩摘要（使�?LLM�?   */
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
   * 生成简单摘要（�?LLM�?   */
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
   * 构建摘要提示�?   */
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
   * 裁剪旧的工具输出
   * 保留最近的工具输出，裁剪较旧的
   */
  async _prune(sessionId, messages) {
    const PRUNE_PROTECT = 40000 // 保留最近的工具输出 token �?
    const PRUNE_MINIMUM = 20000 // 至少裁剪这么�?token 才有意义

    let total = 0
    let pruned = 0
    const toPrune = []

    // 从后往前遍历，跳过最近的轮次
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
          const estimate = this._estimateTokens(part.data.output)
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
   * 简�?token 估算�? 字符 �?1 token�?   */
  _estimateTokens(text) {
    if (!text) return 0
    return Math.ceil(text.length / 4)
  }

  /**
   * 更新配置
   */
  updateConfig(newConfig) {
    this.config = { ...this.config, ...newConfig }
  }
}
