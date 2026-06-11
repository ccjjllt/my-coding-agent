// ============================================================
// 模型定价表 — 各模型每百万 token 价格（美元）
// ============================================================

/**
 * @typedef {Object} ModelCosts
 * @property {number} inputTokens - 输入 token 价格 ($/M)
 * @property {number} outputTokens - 输出 token 价格 ($/M)
 * @property {number} promptCacheWriteTokens - 缓存写入价格 ($/M)
 * @property {number} promptCacheReadTokens - 缓存读取价格 ($/M)
 */

/**
 * 定价阶梯
 */
const COST_TIERS = {
  // Sonnet 系列: $3/$15
  SONNET: {
    inputTokens: 3,
    outputTokens: 15,
    promptCacheWriteTokens: 3.75,
    promptCacheReadTokens: 0.30,
  },

  // Opus 4/4.1: $15/$75
  OPUS_OLD: {
    inputTokens: 15,
    outputTokens: 75,
    promptCacheWriteTokens: 18.75,
    promptCacheReadTokens: 1.50,
  },

  // Opus 4.5+/4.6+/4.7: $5/$25
  OPUS_NEW: {
    inputTokens: 5,
    outputTokens: 25,
    promptCacheWriteTokens: 6.25,
    promptCacheReadTokens: 0.50,
  },

  // Opus 4.7 fast: $30/$150
  OPUS_FAST: {
    inputTokens: 30,
    outputTokens: 150,
    promptCacheWriteTokens: 37.50,
    promptCacheReadTokens: 3.00,
  },

  // Haiku 3.5: $0.80/$4
  HAIKU_35: {
    inputTokens: 0.80,
    outputTokens: 4,
    promptCacheWriteTokens: 1.00,
    promptCacheReadTokens: 0.08,
  },

  // Haiku 4.5: $1/$5
  HAIKU_45: {
    inputTokens: 1,
    outputTokens: 5,
    promptCacheWriteTokens: 1.25,
    promptCacheReadTokens: 0.10,
  },

  // MiMo: 免费 / 低价
  MIMO: {
    inputTokens: 0,
    outputTokens: 0,
    promptCacheWriteTokens: 0,
    promptCacheReadTokens: 0,
  },

  // DeepSeek: $0.14/$0.28
  DEEPSEEK: {
    inputTokens: 0.14,
    outputTokens: 0.28,
    promptCacheWriteTokens: 0.14,
    promptCacheReadTokens: 0.014,
  },

  // GLM-4: $0.10/$0.10
  GLM: {
    inputTokens: 0.10,
    outputTokens: 0.10,
    promptCacheWriteTokens: 0.10,
    promptCacheReadTokens: 0.01,
  },

  // Kimi: $0.52/$2.00
  KIMI: {
    inputTokens: 0.52,
    outputTokens: 2.00,
    promptCacheWriteTokens: 0.52,
    promptCacheReadTokens: 0.052,
  },

  // MiniMax: $0.15/$1.00
  MINIMAX: {
    inputTokens: 0.15,
    outputTokens: 1.00,
    promptCacheWriteTokens: 0.15,
    promptCacheReadTokens: 0.015,
  },
}

/**
 * 模型名 → 定价阶梯映射
 */
const MODEL_COST_MAP = {
  // Anthropic
  'claude-3-5-haiku': COST_TIERS.HAIKU_35,
  'claude-haiku-4-5': COST_TIERS.HAIKU_45,
  'claude-sonnet-4': COST_TIERS.SONNET,
  'claude-sonnet-4-5': COST_TIERS.SONNET,
  'claude-sonnet-4-6': COST_TIERS.SONNET,
  'claude-opus-4': COST_TIERS.OPUS_OLD,
  'claude-opus-4-1': COST_TIERS.OPUS_OLD,
  'claude-opus-4-5': COST_TIERS.OPUS_NEW,
  'claude-opus-4-6': COST_TIERS.OPUS_NEW,
  'claude-opus-4-7': COST_TIERS.OPUS_NEW,

  // MiMo
  'mimo-v2-pro': COST_TIERS.MIMO,
  'mimo-v2.5-pro': COST_TIERS.MIMO,
  'mimo-v2-flash': COST_TIERS.MIMO,

  // DeepSeek
  'deepseek-chat': COST_TIERS.DEEPSEEK,
  'deepseek-v3': COST_TIERS.DEEPSEEK,
  'deepseek-r1': COST_TIERS.DEEPSEEK,
  'deepseek-reasoner': COST_TIERS.DEEPSEEK,

  // GLM
  'glm-4': COST_TIERS.GLM,
  'glm-4-plus': COST_TIERS.GLM,
  'glm-4-flash': COST_TIERS.GLM,

  // Kimi
  'moonshot-v1': COST_TIERS.KIMI,
  'kimi-k2': COST_TIERS.KIMI,
  'kimi-latest': COST_TIERS.KIMI,

  // MiniMax
  'MiniMax-M1': COST_TIERS.MINIMAX,
  'abab6.5': COST_TIERS.MINIMAX,
}

/**
 * 获取模型的定价
 * @param {string} model - 模型名
 * @returns {ModelCosts}
 */
export function getModelCosts(model) {
  const lower = model.toLowerCase()

  // 精确匹配
  if (MODEL_COST_MAP[model]) return MODEL_COST_MAP[model]

  // 模糊匹配
  for (const [pattern, costs] of Object.entries(MODEL_COST_MAP)) {
    if (lower.includes(pattern.toLowerCase())) return costs
  }

  // 默认 — 使用 SONNET 阶梯
  return COST_TIERS.SONNET
}

/**
 * 计算 token 使用的美元成本
 *
 * 公式：
 * cost = (input/M) * inputRate + (output/M) * outputRate
 *      + (cacheRead/M) * cacheReadRate + (cacheWrite/M) * cacheWriteRate
 *
 * @param {string} model - 模型名
 * @param {object} usage - token 使用量
 * @param {number} usage.inputTokens - 输入 token
 * @param {number} usage.outputTokens - 输出 token
 * @param {number} [usage.cacheReadInputTokens] - 缓存读取 token
 * @param {number} [usage.cacheCreationInputTokens] - 缓存创建 token
 * @returns {number} 美元成本
 */
export function calculateUSDCost(model, usage) {
  const costs = getModelCosts(model)

  const input = (usage.inputTokens || 0) / 1_000_000
  const output = (usage.outputTokens || 0) / 1_000_000
  const cacheRead = (usage.cacheReadInputTokens || 0) / 1_000_000
  const cacheWrite = (usage.cacheCreationInputTokens || 0) / 1_000_000

  return (
    input * costs.inputTokens +
    output * costs.outputTokens +
    cacheRead * costs.promptCacheReadTokens +
    cacheWrite * costs.promptCacheWriteTokens
  )
}

/**
 * 格式化美元金额
 * @param {number} cost
 * @returns {string}
 */
export function formatCostUSD(cost) {
  if (cost === 0) return '$0.00'
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  if (cost < 1) return `$${cost.toFixed(3)}`
  return `$${cost.toFixed(2)}`
}

/**
 * 获取所有可用的定价阶梯名
 * @returns {string[]}
 */
export function getAvailableCostTiers() {
  return Object.keys(COST_TIERS)
}

export { COST_TIERS }
