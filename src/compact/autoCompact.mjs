// ============================================================
// Auto Compact — 三道防线的上下文压缩阈值
// ============================================================

import { getEffectiveContextWindow, getContextWindowForModel, getModelMaxOutputTokens } from './contextWindows.mjs'

/**
 * 关键常量
 */
const AUTOCOMPACT_BUFFER_TOKENS = 13_000     // 缓冲区
const WARNING_BUFFER_TOKENS = 20_000         // 警告阈值缓冲（距 threshold）
const ERROR_BUFFER_TOKENS = 10_000           // 错误阈值缓冲（距 threshold，比 warning 更近）
const MANUAL_COMPACT_BUFFER_TOKENS = 3_000   // 手动压缩缓冲
const MAX_CONSECUTIVE_FAILURES = 3           // 熔断器：连续失败 3 次停止

/**
 * 熔断器状态
 * @type {{consecutiveFailures: number, disabled: boolean}}
 */
export function createAutoCompactState() {
  return {
    circuitBreaker: {
      consecutiveFailures: 0,
      disabled: false,
    },
  }
}

const defaultAutoCompactState = createAutoCompactState()

function resolveState(stateOrOptions) {
  if (!stateOrOptions) return defaultAutoCompactState
  if (stateOrOptions.circuitBreaker) return stateOrOptions
  if (stateOrOptions.state?.circuitBreaker) return stateOrOptions.state
  return defaultAutoCompactState
}

/**
 * 获取 Auto Compact 阈值
 *
 * 阈值 = 有效上下文窗口 - 缓冲区
 *
 * 示例（200K 模型，20K 输出预留）：
 * 200,000 - 20,000 - 13,000 = 167,000 tokens
 *
 * @param {string} model
 * @returns {{threshold: number, effectiveContextWindow: number, warningThreshold: number, errorThreshold: number, blockingLimit: number}}
 */
export function getAutoCompactThresholds(model) {
  const effectiveContextWindow = getEffectiveContextWindow(model)

  const threshold = effectiveContextWindow - AUTOCOMPACT_BUFFER_TOKENS
  const warningThreshold = threshold - WARNING_BUFFER_TOKENS
  const errorThreshold = threshold - ERROR_BUFFER_TOKENS
  const blockingLimit = effectiveContextWindow - MANUAL_COMPACT_BUFFER_TOKENS

  return {
    threshold,
    effectiveContextWindow,
    warningThreshold,
    errorThreshold,
    blockingLimit,
  }
}

/**
 * 判断是否需要 Auto Compact
 *
 * @param {number} currentTokenCount - 当前 token 使用量
 * @param {string} model - 模型名
 * @returns {{shouldCompact: boolean, reason?: string, percent?: number}}
 */
export function shouldAutoCompact(currentTokenCount, model, options = {}) {
  const state = resolveState(options)
  const circuitBreaker = state.circuitBreaker

  // 熔断器
  if (circuitBreaker.disabled) {
    return { shouldCompact: false, reason: 'circuit_breaker' }
  }

  // 环境变量禁用
  if (process.env.DISABLE_AUTO_COMPACT === '1' || process.env.DISABLE_COMPACT === '1') {
    return { shouldCompact: false, reason: 'disabled' }
  }

  const { threshold, effectiveContextWindow } = getAutoCompactThresholds(model)
  const percent = (currentTokenCount / effectiveContextWindow) * 100

  if (currentTokenCount >= threshold) {
    return {
      shouldCompact: true,
      reason: `token usage (${formatTokenCount(currentTokenCount)}) exceeds threshold (${formatTokenCount(threshold)})`,
      percent,
    }
  }

  return { shouldCompact: false, percent }
}

/**
 * 计算 token 警告状态
 *
 * @param {number} currentTokenCount
 * @param {string} model
 * @returns {{level: 'normal'|'warning'|'error'|'blocking', percent: number, message?: string}}
 */
export function calculateTokenWarningState(currentTokenCount, model) {
  const { threshold, warningThreshold, errorThreshold, blockingLimit, effectiveContextWindow } = getAutoCompactThresholds(model)
  const percent = (currentTokenCount / effectiveContextWindow) * 100

  if (currentTokenCount >= blockingLimit) {
    return {
      level: 'blocking',
      percent,
      message: `⚠️ 上下文已满 (${formatTokenCount(currentTokenCount)}/${formatTokenCount(effectiveContextWindow)})，请手动压缩`,
    }
  }

  if (currentTokenCount >= errorThreshold) {
    return {
      level: 'error',
      percent,
      message: `⚠️ 上下文即将溢出 (${percent.toFixed(1)}%)，建议压缩`,
    }
  }

  if (currentTokenCount >= warningThreshold) {
    return {
      level: 'warning',
      percent,
      message: `💡 上下文使用 ${percent.toFixed(1)}%，接近阈值`,
    }
  }

  return { level: 'normal', percent }
}

/**
 * 记录一次压缩失败
 */
export function recordCompactFailure(stateOrOptions) {
  const { circuitBreaker } = resolveState(stateOrOptions)
  circuitBreaker.consecutiveFailures++
  if (circuitBreaker.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    circuitBreaker.disabled = true
  }
}

/**
 * 记录一次压缩成功
 */
export function recordCompactSuccess(stateOrOptions) {
  const { circuitBreaker } = resolveState(stateOrOptions)
  circuitBreaker.consecutiveFailures = 0
  circuitBreaker.disabled = false
}

/**
 * 获取熔断器状态
 * @returns {object}
 */
export function getCircuitBreakerStatus(stateOrOptions) {
  return { ...resolveState(stateOrOptions).circuitBreaker }
}

export function resetCircuitBreaker(stateOrOptions) {
  const { circuitBreaker } = resolveState(stateOrOptions)
  circuitBreaker.consecutiveFailures = 0
  circuitBreaker.disabled = false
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
