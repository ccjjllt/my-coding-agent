// ============================================================
// Provider 故障转移链（P2.1）
//
// 对标 cc-haha 的 ProviderRegistry + failover 思路。此前 streamWithProvider
// 在 provider 失败时直接抛错，单个 provider 宕机就中断整个 turn。只有 swarm
// Coordinator 有跨模型档位重试。
//
// 本模块提供引擎级 failover：给定一个"目标 provider 优先级列表"，依次尝试，
// 失败的 provider 进入冷却期（默认 30s），冷却期内跳过。这让 agent loop 对
// 单个 provider 宕机具备韧性。
// ============================================================

const DEFAULT_COOLDOWN_MS = 30_000

/**
 * Provider 健康注册表。跟踪每个 provider 的冷却状态（失败后冷却期内跳过）。
 * 进程内单例，所有 failover 链共享。
 */
export class ProviderHealthRegistry {
  constructor() {
    /** @type {Map<string, {failedAt: number, cooldownUntil: number, consecutiveFailures: number}>} */
    this._state = new Map()
  }

  /**
   * 标记一个 provider 为失败（进入冷却）。
   * @param {string} providerKey
   * @param {number} [cooldownMs]
   */
  markFailed(providerKey, cooldownMs = DEFAULT_COOLDOWN_MS) {
    const now = Date.now()
    const prev = this._state.get(providerKey) || { consecutiveFailures: 0 }
    const consecutiveFailures = prev.consecutiveFailures + 1
    // 指数退避：连续失败越多冷却越长（上限 5 分钟）
    const backoff = Math.min(cooldownMs * Math.pow(2, consecutiveFailures - 1), 300_000)
    this._state.set(providerKey, {
      failedAt: now,
      cooldownUntil: now + backoff,
      consecutiveFailures,
    })
  }

  /**
   * 标记一个 provider 为健康（清除冷却）。
   * @param {string} providerKey
   */
  markHealthy(providerKey) {
    this._state.delete(providerKey)
  }

  /**
   * 判断 provider 是否在冷却期内（应跳过）。
   * @param {string} providerKey
   * @returns {boolean}
   */
  isCoolingDown(providerKey) {
    const entry = this._state.get(providerKey)
    if (!entry) return false
    if (Date.now() >= entry.cooldownUntil) {
      // 冷却已过，自动恢复（但保留 failure 计数供下次失败时退避）
      return false
    }
    return true
  }

  /**
   * 获取 provider 的健康摘要（诊断用）。
   */
  getStatus(providerKey) {
    const entry = this._state.get(providerKey)
    if (!entry) return { healthy: true, consecutiveFailures: 0 }
    return {
      healthy: !this.isCoolingDown(providerKey),
      consecutiveFailures: entry.consecutiveFailures,
      cooldownUntil: entry.cooldownUntil,
      coolingDownRemaining: Math.max(0, entry.cooldownUntil - Date.now()),
    }
  }

  /** 重置所有状态（测试用） */
  reset() {
    this._state.clear()
  }
}

/** 进程内单例 */
let _registry = null
export function getProviderHealthRegistry() {
  if (!_registry) _registry = new ProviderHealthRegistry()
  return _registry
}
export function resetProviderHealthRegistry() {
  if (_registry) _registry.reset()
}

/**
 * 判断一个错误是否可重试（瞬时故障：5xx、连接、超时、429）。
 * 沿用 providers.mjs 的 isRetryableLlmError 语义。
 * P2.1：SDK 会把 fetch 抛错封装成 'Connection error.'（原始错误在 cause），
 * 故遍历 cause 链查找原始 status/code。
 */
export function isFailoverRetryable(err) {
  if (!err) return false
  // 遍历 cause 链（SDK 封装、fetch 封装）
  let cur = err
  const visited = new Set()
  while (cur && !visited.has(cur)) {
    visited.add(cur)
    const status = cur.status || cur.statusCode
    if (status >= 500 && status < 600) return true
    if (status === 429) return true
    const code = cur.code || cur.name
    if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) return true
    const msg = String(cur.message || '')
    if (/timeout|timed out|socket hang up|network|getaddrinfo|connection error/i.test(msg)) return true
    cur = cur.cause
  }
  // 4xx（非 429）通常是客户端错误（鉴权/参数），不应 failover 到别的 provider
  return false
}
