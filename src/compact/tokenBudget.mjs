// ============================================================
// Token 预算 — 用户指定的 token 预算解析和跟踪
// ============================================================

/**
 * 解析用户消息中的 token 预算指令
 *
 * 支持格式：
 * - "+500k" — 额外 500K tokens
 * - "use 2M tokens" — 使用 2M tokens
 * - "+500000" — 额外 500000 tokens
 *
 * @param {string} message - 用户消息
 * @returns {number|null} 解析到的 token 数量，或 null
 */
export function parseTokenBudget(message) {
  const patterns = [
    /\+(\d+)k/i,          // +500k
    /\+(\d+)m/i,          // +500k → 500,000
    /\+(\d+)/,            // +500000
    /use\s+(\d+)k/i,      // use 500k
    /use\s+(\d+)m/i,      // use 2M
    /use\s+(\d+)/,        // use 500000
    /budget[:\s]+(\d+)k/i, // budget: 500k
    /budget[:\s]+(\d+)m/i, // budget: 2M
    /budget[:\s]+(\d+)/,   // budget: 500000
  ]

  for (const pattern of patterns) {
    const match = message.match(pattern)
    if (match) {
      const value = parseInt(match[1], 10)
      const str = match[0].toLowerCase()

      if (str.includes('k')) return value * 1_000
      if (str.includes('m')) return value * 1_000_000
      return value
    }
  }

  return null
}

/**
 * Token 预算跟踪器
 */
export class TokenBudget {
  /**
   * @param {number} totalBudget - 总预算（token 数）
   */
  constructor(totalBudget) {
    this.total = totalBudget
    this.spent = 0
    this.startTime = Date.now()
  }

  /**
   * 记录已消耗的 token
   * @param {number} amount
   */
  consume(amount) {
    this.spent += amount
  }

  /**
   * 获取剩余预算
   * @returns {number}
   */
  remaining() {
    return Math.max(0, this.total - this.spent)
  }

  /**
   * 获取使用百分比
   * @returns {number}
   */
  percent() {
    if (this.total <= 0) return 0
    return (this.spent / this.total) * 100
  }

  /**
   * 是否已耗尽
   * @returns {boolean}
   */
  isExhausted() {
    return this.spent >= this.total
  }

  /**
   * 是否应该继续
   * @param {number} [threshold=90] - 阈值百分比
   * @returns {boolean}
   */
  shouldContinue(threshold = 90) {
    return this.percent() < threshold
  }

  /**
   * 是否处于递减收益
   * 连续 3 轮未产生有用输出
   * @param {number} consecutiveUseless - 连续无用轮数
   * @returns {boolean}
   */
  hasDiminishingReturns(consecutiveUseless) {
    return consecutiveUseless >= 3
  }

  /**
   * 获取状态摘要
   * @returns {object}
   */
  getSummary() {
    return {
      total: this.total,
      spent: this.spent,
      remaining: this.remaining(),
      percent: this.percent(),
      isExhausted: this.isExhausted(),
    }
  }

  /**
   * 格式化为字符串
   * @returns {string}
   */
  format() {
    const pct = this.percent().toFixed(1)
    return `${formatTokenCount(this.spent)}/${formatTokenCount(this.total)} (${pct}%)`
  }
}

/**
 * 格式化 token 数量
 * @param {number} n
 * @returns {string}
 */
function formatTokenCount(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`
  return String(n)
}
