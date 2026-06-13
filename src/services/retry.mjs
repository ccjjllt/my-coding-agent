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
    signal,
    sleepFn = sleep,
  } = options

  let lastError

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    throwIfAborted(signal)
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
      await sleepFn(delay, signal)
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
  if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR') return false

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
  if (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT' || err.code === 'ECONNREFUSED' || err.code === 'UND_ERR_CONNECT_TIMEOUT') {
    return true
  }
  if (err.name === 'TimeoutError' || err.name === 'FetchError') return true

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
  const retryAfterHeader = getHeader(err.headers, 'retry-after')
  if (status === 429 && retryAfterHeader) {
    const retryAfter = parseInt(retryAfterHeader, 10)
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
function sleep(ms, signal) {
  if (!signal) return new Promise(resolve => setTimeout(resolve, ms))
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(id)
      reject(abortError(signal.reason))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function getHeader(headers, name) {
  if (!headers) return undefined
  if (typeof headers.get === 'function') return headers.get(name)
  return headers[name] || headers[name.toLowerCase()] || headers[name.toUpperCase()]
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal.reason)
}

function abortError(reason) {
  if (reason instanceof Error) return reason
  const err = new Error(reason ? String(reason) : 'operation aborted')
  err.name = 'AbortError'
  err.code = 'ABORT_ERR'
  return err
}

export { DEFAULT_MAX_RETRIES, MAX_529_RETRIES, BASE_DELAY_MS, MAX_DELAY_MS, shouldRetry, calculateDelay }
