// ============================================================
// 上下文窗口管理 — 各模型的上下文窗口大小
// ============================================================

/**
 * 模型上下文窗口映射
 * key: 模型名（模糊匹配）
 * value: 最大 token 数
 */
const MODEL_CONTEXT_WINDOWS = {
  // Anthropic
  'claude-opus-4-7': 1_000_000,
  'claude-opus-4-6': 1_000_000,
  'claude-opus-4-5': 200_000,
  'claude-opus-4-1': 200_000,
  'claude-opus-4': 200_000,
  'claude-sonnet-4-6': 200_000,
  'claude-sonnet-4-5': 200_000,
  'claude-sonnet-4': 200_000,
  'claude-haiku-4-5': 200_000,
  'claude-3-7-sonnet': 200_000,
  'claude-3-5-sonnet': 200_000,
  'claude-3-5-haiku': 200_000,
  'claude-3-opus': 200_000,

  // MiMo (1M)
  'mimo-v2-pro': 1_000_000,
  'mimo-v2.5-pro': 1_000_000,
  'mimo-v2-flash': 1_000_000,

  // DeepSeek
  'deepseek-chat': 128_000,
  'deepseek-v3': 128_000,
  'deepseek-r1': 128_000,
  'deepseek-reasoner': 128_000,

  // GLM
  'glm-4': 128_000,
  'glm-4-plus': 128_000,
  'glm-4-flash': 128_000,

  // Kimi
  'moonshot-v1': 128_000,
  'kimi-k2': 262_144,
  'kimi-latest': 128_000,

  // MiniMax
  'MiniMax-M1': 256_000,
  'abab6.5': 204_800,

  // OpenAI
  'gpt-4.1': 1_047_576,
  'gpt-4o': 128_000,
  'gpt-4-turbo': 128_000,
  'gpt-5': 400_000,
  'o3': 200_000,
  'o4-mini': 200_000,
}

/**
 * 默认上下文窗口
 */
const DEFAULT_CONTEXT_WINDOW = 200_000

/**
 * 最大输出 token（用于压缩摘要）
 */
const MAX_OUTPUT_TOKENS_FOR_SUMMARY = 20_000

/**
 * 获取模型的上下文窗口大小
 *
 * @param {string} model - 模型名
 * @returns {number} 上下文窗口 token 数
 */
export function getContextWindowForModel(model) {
  const lower = model.toLowerCase()

  // 精确匹配
  if (MODEL_CONTEXT_WINDOWS[model]) return MODEL_CONTEXT_WINDOWS[model]

  // 模糊匹配
  for (const [pattern, size] of Object.entries(MODEL_CONTEXT_WINDOWS)) {
    if (lower.includes(pattern.toLowerCase())) return size
  }

  return DEFAULT_CONTEXT_WINDOW
}

/**
 * 获取模型的最大输出 token 数
 *
 * @param {string} model - 模型名
 * @returns {number}
 */
export function getModelMaxOutputTokens(model) {
  const lower = model.toLowerCase()

  // Opus 4.6+: 64K default, 128K upper
  if (lower.includes('opus-4-6') || lower.includes('opus-4-7')) return 64_000

  // Sonnet 4.6: 32K default, 128K upper
  if (lower.includes('sonnet-4-6')) return 32_000

  // Sonnet/Opus/Haiku 4+: 32K default
  if (lower.includes('opus') || lower.includes('sonnet') || lower.includes('haiku')) return 32_000

  // MiMo: 32K
  if (lower.includes('mimo')) return 32_000

  // DeepSeek: 8K
  if (lower.includes('deepseek')) return 8_000

  // GLM: 4K
  if (lower.includes('glm')) return 4_000

  // Kimi: 8K
  if (lower.includes('kimi') || lower.includes('moonshot')) return 8_000

  // 默认 32K
  return 32_000
}

/**
 * 获取有效上下文窗口（减去输出预留）
 *
 * @param {string} model - 模型名
 * @returns {number}
 */
export function getEffectiveContextWindow(model) {
  const contextWindow = getContextWindowForModel(model)
  const maxOutput = Math.min(getModelMaxOutputTokens(model), MAX_OUTPUT_TOKENS_FOR_SUMMARY)

  // 允许环境变量覆盖
  const override = process.env.AUTO_COMPACT_WINDOW
  if (override) {
    const parsed = parseInt(override, 10)
    if (!isNaN(parsed) && parsed > 0) {
      return Math.min(contextWindow - maxOutput, parsed)
    }
  }

  return contextWindow - maxOutput
}

/**
 * 判断模型是否支持 1M 上下文
 *
 * @param {string} model
 * @returns {boolean}
 */
export function supports1MContext(model) {
  return getContextWindowForModel(model) >= 1_000_000
}

export {
  MODEL_CONTEXT_WINDOWS,
  DEFAULT_CONTEXT_WINDOW,
  MAX_OUTPUT_TOKENS_FOR_SUMMARY,
}
