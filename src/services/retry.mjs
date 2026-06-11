// ============================================================
// 重试机制 — 指数退避 + 529 特殊处理
// ============================================================

/**
 * 重试常量
 */
const DEFAULT_MAX_RETRIES = 10
const MAX_529_RETRIES = 3       // 529 (容量) 错误最多重试 3 次
const BASE_DELAY_MS = 500       // 基础延迟
const MAX_DELAY_MS = 30_000     // 最大延迟

/**
 * 带重试的异步函数执行
 *
 * 特性：
 * - 指数退避（base * 2^attempt + jitter）
 * - 529 错误特殊处理（容量限制，最多重试 3 次）
 * - 可配置最大重试次数
 *
 * @param {Function} fn - 要执行的异步函数
 * @param {object} [options]
 * @param {number} [options.maxRetries=10]
 * @param {boolean} [options.isForeground=true] - 是否前台查询
 * @param {Function} [options.onRetry] - 重试回调
 * @returns {Promise<*>}
 */
export async function withRetry(fn, options = {}) {
  const {
    maxRetries = DEFAULT_MAX_RETRIES,
    isForeground = true,
    onRetry,
  } = options

  let lastError

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn(attempt)
    } catch (err) {
      lastError = err

      // 检查是否应该重试
      if (!shouldRetry(err, attempt, maxRetries, isForeground)) {
        throw err
      }

      // 计算延迟
      const delay = calculateDelay(attempt, err)

      // 通知回调
      if (onRetry) {
        onRetry({ attempt, error: err, delay, maxRetries })
      }

      // 等待
      await sleep(delay)
    }
  }

  throw lastError
}

/**
 * 判断是否应该重试
 * @param {Error} err
 * @param {number} attempt
 * @param {number} maxRetries
 * @param {boolean} isForeground
 * @returns {boolean}
 */
function shouldRetry(err, attempt, maxRetries, isForeground) {
  if (attempt >= maxRetries) return false

  const status = err.status || err.statusCode || err.code

  // 529 — 容量限制
  if (status === 529) {
    if (!isForeground) return false  // 后台任务不重试 529
    return attempt < MAX_529_RETRIES
  }

  // 429 — 速率限制
  if (status === 429) return true

  // 5xx — 服务器错误
  if (status >= 500 && status < 600) return true

  // 网络错误
  if (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT' || err.code === 'ECONNREFUSED') {
    return true
  }

  // 4xx 客户端错误 — 不重试
  if (status >= 400 && status < 500) return false

  return false
}

/**
 * 计算重试延迟（指数退避 + 抖动）
 * @param {number} attempt
 * @param {Error} err
 * @returns {number} 毫秒
 */
function calculateDelay(attempt, err) {
  const status = err.status || err.statusCode || 0

  // 429 — 使用 Retry-After 头
  if (status === 429 && err.headers?.['retry-after']) {
    const retryAfter = parseInt(err.headers['retry-after'], 10)
    if (!isNaN(retryAfter)) return retryAfter * 1000
  }

  // 指数退避
  const baseDelay = BASE_DELAY_MS * Math.pow(2, attempt)
  const jitter = Math.random() * baseDelay * 0.3

  return Math.min(baseDelay + jitter, MAX_DELAY_MS)
}

/**
 * 睡眠
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export { DEFAULT_MAX_RETRIES, MAX_529_RETRIES, BASE_DELAY_MS, MAX_DELAY_MS }
