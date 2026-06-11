// ============================================================
// Token 计数器（升级版）— 支持缓存 token 和 API usage 追踪
// ============================================================

/**
 * 估算 token 数量
 * 英文 ≈ 1 token/4 chars，中文 ≈ 1 token/1.5 chars
 *
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (!text) return 0
  const chinese = (text.match(/[一-鿿]/g) || []).length
  const ratio = chinese / (text.length || 1)
  const charsPerToken = 1.5 + (1 - ratio) * 2.5
  return Math.ceil(text.length / charsPerToken)
}

/**
 * 估算消息列表的 token 总量
 *
 * @param {object[]} messages
 * @returns {number}
 */
export function estimateMessagesTokens(messages) {
  let total = 0
  for (const msg of messages) {
    if (typeof msg.content === 'string') {
      total += estimateTokens(msg.content)
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        total += estimateBlockTokens(block)
      }
    }
    total += 10 // per-message overhead
  }
  return total
}

/**
 * 估算单个 content block 的 token 数
 *
 * @param {object} block
 * @returns {number}
 */
export function estimateBlockTokens(block) {
  switch (block.type) {
    case 'text':
      return estimateTokens(block.text)

    case 'tool_use':
      return estimateTokens(block.name) + estimateTokens(JSON.stringify(block.input || {}))

    case 'tool_result':
      if (typeof block.content === 'string') return estimateTokens(block.content)
      if (Array.isArray(block.content)) {
        return block.content.reduce((sum, b) => sum + estimateBlockTokens(b), 0)
      }
      return estimateTokens(JSON.stringify(block.content))

    case 'image':
    case 'document':
      return 2000 // 固定估计

    case 'thinking':
    case 'redacted_thinking':
      return estimateTokens(block.thinking || '')

    default:
      return estimateTokens(JSON.stringify(block))
  }
}

/**
 * 从 API usage 对象计算总 token 数
 *
 * @param {object} usage - API 返回的 usage
 * @returns {number}
 */
export function getTokenCountFromUsage(usage) {
  if (!usage) return 0
  return (
    (usage.inputTokens || 0) +
    (usage.cacheCreationInputTokens || 0) +
    (usage.cacheReadInputTokens || 0) +
    (usage.outputTokens || 0)
  )
}

/**
 * 规范化 usage 数据（统一不同提供商的字段名）
 *
 * @param {object} raw - 原始 usage
 * @returns {{inputTokens: number, outputTokens: number, cacheReadInputTokens: number, cacheCreationInputTokens: number}}
 */
export function normalizeUsage(raw) {
  if (!raw) {
    return { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }
  }

  return {
    inputTokens: raw.inputTokens || raw.prompt_tokens || raw.promptTokens || 0,
    outputTokens: raw.outputTokens || raw.completion_tokens || raw.completionTokens || 0,
    cacheReadInputTokens: raw.cacheReadInputTokens || raw.cached_tokens || raw.promptCacheReadTokens || 0,
    cacheCreationInputTokens: raw.cacheCreationInputTokens || raw.cache_creation_tokens || 0,
  }
}

/**
 * 权威 token 计数：找到最后一条有 API usage 的消息 + 后续估算
 *
 * @param {object[]} messages
 * @returns {number}
 */
export function tokenCountWithEstimation(messages) {
  // 从后往前找最后一条有 usage 的消息
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg._usage) {
      const usageTokens = getTokenCountFromUsage(msg._usage)
      const remaining = messages.slice(i + 1)
      const remainingTokens = estimateMessagesTokens(remaining)
      return usageTokens + remainingTokens
    }
  }

  // 没有找到 usage 数据 — 全部估算
  return estimateMessagesTokens(messages)
}
