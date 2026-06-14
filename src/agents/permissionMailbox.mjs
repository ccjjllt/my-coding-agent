// ============================================================
// Permission Mailbox（P2.4）— worker 权限委派
//
// 对标 cc-haha 的 swarmWorkerHandler。sub-agent/worker 无独立权限 UI，
// 遇需确认操作时通过 mailbox 转发给 leader（主进程），leader 决策后回传。
//
// 设计：基于 eventBus 的请求-响应通道。worker 发 permission:request 事件，
// 注册一个 Promise resolver；leader 监听该事件，决策后发 permission:decision，
// resolver 被唤起。带超时（worker 不无限阻塞）。
// ============================================================

const DEFAULT_TIMEOUT_MS = 120_000 // worker 等待 leader 决策最多 2 分钟

/**
 * 权限委派邮箱。绑定一个 eventBus，提供 worker 侧请求 + leader 侧监听。
 */
export class PermissionMailbox {
  constructor(eventBus, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.eventBus = eventBus
    this.timeoutMs = timeoutMs
    /** @type {Map<string, {resolve: Function, reject: Function, timer: any}>} */
    this._pending = new Map()
    this._leaderHandler = null
  }

  /**
   * Worker 侧：请求 leader 对一个操作做权限决策。
   * 返回 Promise<decision>，leader 决策后 resolve。
   *
   * @param {object} request
   * @param {string} request.actorId - worker 标识
   * @param {string} request.toolName
   * @param {object} request.input
   * @param {string} [request.reason]
   * @returns {Promise<{allowed: boolean, reason?: string}>}
   */
  async request(request) {
    const requestId = `${request.actorId}:${request.toolName}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._pending.has(requestId)) {
          this._pending.delete(requestId)
          // 超时：保守拒绝（不阻塞 worker，但操作不执行）
          resolve({ allowed: false, reason: `permission delegation timed out after ${this.timeoutMs}ms` })
        }
      }, this.timeoutMs)

      this._pending.set(requestId, { resolve, reject, timer })

      this.eventBus.publish('permission:request', { requestId, ...request })
    })
  }

  /**
   * Leader 侧：监听 worker 的权限请求，用 handler 决策。
   * handler 可以是同步或异步，返回 {allowed, reason}。
   *
   * @param {(request: object) => Promise<{allowed: boolean, reason?: string}>} handler
   */
  startListening(handler) {
    if (this._leaderHandler) this.stopListening()

    // Leader 订阅 request 事件 → 调 handler → 发 decision 事件
    this._unsubRequest = this.eventBus.subscribe('permission:request', async (event) => {
      const { requestId, ...request } = event?.data || event || {}
      try {
        const decision = await handler(request)
        this.eventBus.publish('permission:decision', { requestId, ...decision })
      } catch (err) {
        this.eventBus.publish('permission:decision', {
          requestId,
          allowed: false,
          reason: `leader handler error: ${err?.message || err}`,
        })
      }
    })

    // 同时订阅 decision 事件以唤起 pending worker（worker 自己监听自己的 decision）
    this._unsubDecision = this.eventBus.subscribe('permission:decision', (event) => {
      const { requestId, allowed, reason } = event?.data || event || {}
      const pending = this._pending.get(requestId)
      if (pending) {
        clearTimeout(pending.timer)
        this._pending.delete(requestId)
        pending.resolve({ allowed, reason })
      }
    })
  }

  /**
   * Leader 侧：停止监听。
   */
  stopListening() {
    this._unsubRequest?.()
    this._unsubDecision?.()
    this._unsubRequest = null
    this._unsubDecision = null
  }

  /**
   * 清理所有 pending 请求（进程退出/会话结束时调用）。
   */
  clear() {
    for (const { timer, resolve } of this._pending.values()) {
      clearTimeout(timer)
      resolve({ allowed: false, reason: 'mailbox cleared' })
    }
    this._pending.clear()
  }
}

/**
 * 便捷工厂：创建一个已绑定 eventBus 的 PermissionMailbox。
 */
export function createPermissionMailbox(eventBus, options) {
  return new PermissionMailbox(eventBus, options)
}
