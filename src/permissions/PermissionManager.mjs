// ============================================================
// PermissionManager — 权限管理（ask/allow/deny 流程、审批跟踪、代理权限覆盖）
//
// @deprecated E1：此 EventEmitter 版权限管理器是与活跃 PermissionContext.check
// （src/permissions/permissions.mjs，由 src/services/tool-orchestration.mjs 调用）
// 并行的第二套实现，dispatcher 从不使用它。仅保留以兼容既有测试与导出。
// 新代码应使用 PermissionContext，不要扩展本类。
// ============================================================
import { EventEmitter } from 'events'
import { PermissionAction, fromConfig, mergeRulesets } from './PermissionRules.mjs'
import { checkPermission, evaluate, detectDoomLoop } from './PermissionEvaluator.mjs'

/**
 * 权限请求
 * @typedef {Object} PermissionRequest
 * @property {string} id - 请求 ID
 * @property {string} permission - 权限名称
 * @property {string} pattern - 匹配模式
 * @property {object} input - 工具输入
 * @property {string} toolName - 工具名称
 * @property {number} timestamp - 请求时间
 */

/**
 * 权限管理
   * - 管理全局和代理权
   * - 处理 ask/allow/deny 流程
 * - 跟踪审批状
   * - 检�?doom loop
 */
export class PermissionManager extends EventEmitter {
  constructor(options = {}) {
    super()

    /** @type {Array} 全局规则�?*/
    this.globalRuleset = []

    /** @type {Map<string, Array>} 代理规则�?*/
    this.agentRulesets = new Map()

    /** @type {Array} 已批准的模式（会话级别） */
    this.approved = []

    /** @type {Map<string, PermissionRequest>} 待处理请�?*/
    this.pending = new Map()

    /** @type {Array} 最近的工具调用记录（用�?doom loop 检测） */
    this.recentCalls = []

    /** @type {number} doom loop 阈�?*/
    this.doomLoopThreshold = options.doomLoopThreshold || 3

    /** @type {number} 最大调用记录数 */
    this.maxRecentCalls = options.maxRecentCalls || 50
  }

  /**
   * 从配置加载权限规
   * @param {object|string} permissionConfig - 权限配置
   */
  loadConfig(permissionConfig) {
    this.globalRuleset = fromConfig(permissionConfig)
  }

  /**
   * 设置代理权限
   * @param {string} agentName - 代理名称
   * @param {object|string} permissionConfig - 权限配置
   */
  setAgentPermission(agentName, permissionConfig) {
    const ruleset = fromConfig(permissionConfig)
    this.agentRulesets.set(agentName, ruleset)
  }

  /**
   * 获取代理的合并规则集
   * @param {string} agentName - 代理名称
   * @returns {Array} 合并后的规则�?   */
  getAgentRuleset(agentName) {
    const agentRules = this.agentRulesets.get(agentName) || []
    return mergeRulesets(this.globalRuleset, agentRules)
  }

  /**
   * 检查工具是否有权限
   * @param {string} toolName - 工具名称
   * @param {object} input - 工具输入
   * @param {string} [agentName] - 代理名称
   * @returns {{ allowed: boolean, action: string, reason: string, needsConfirm: boolean }}
   */
  check(toolName, input, agentName) {
    const ruleset = agentName
      ? this.getAgentRuleset(agentName)
      : this.globalRuleset

    const result = checkPermission(toolName, input, ruleset, this.approved)

    return {
      ...result,
      needsConfirm: result.action === PermissionAction.ASK,
    }
  }

  /**
   * 请求权限
   * @param {string} toolName - 工具名称
   * @param {object} input - 工具输入
   * @param {string} [agentName] - 代理名称
   * @returns {Promise<{ allowed: boolean, action: string }>}
   */
  async request(toolName, input, agentName) {
    // 检查权�
    const check = this.check(toolName, input, agentName)

    // 直接允许
    if (check.allowed) {
      return { allowed: true, action: PermissionAction.ALLOW }
    }

    // 直接拒绝
    if (check.action === PermissionAction.DENY) {
      return { allowed: false, action: PermissionAction.DENY }
    }

    // 需要确�
    if (check.needsConfirm) {
      return this._ask(toolName, input, agentName)
    }

    return { allowed: false, action: PermissionAction.DENY }
  }

  /**
   * 向用户请求确
   * @private
   */
  _ask(toolName, input, agentName) {
    return new Promise((resolve) => {
      const id = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const pattern = this._buildPattern(toolName, input)

      const request = {
        id,
        toolName,
        input,
        pattern,
        agentName,
        timestamp: Date.now(),
      }

      this.pending.set(id, request)
      this.emit('ask', request)

      // 等待用户回复
      const handler = (requestId, reply) => {
        if (requestId !== id) return
        this.pending.delete(id)
        this.removeListener('reply', handler)

        if (reply === 'reject') {
          resolve({ allowed: false, action: PermissionAction.DENY })
        } else if (reply === 'once') {
          resolve({ allowed: true, action: PermissionAction.ALLOW })
        } else if (reply === 'always') {
          // 添加到已批准列表
          this.approved.push({
            permission: toolName,
            pattern,
            action: PermissionAction.ALLOW,
          })
          resolve({ allowed: true, action: PermissionAction.ALLOW })
        }
      }

      this.on('reply', handler)
    })
  }

  /**
   * 回复权限请求
   * @param {string} requestId - 请求 ID
   * @param {string} reply - 回复 (once/always/reject)
   */
  reply(requestId, reply) {
    this.emit('reply', requestId, reply)
  }

  /**
   * 拒绝所有待处理请求
   */
  rejectAll() {
    for (const [id] of this.pending) {
      this.emit('reply', id, 'reject')
    }
  }

  /**
   * 记录工具调用（用�?doom loop 检测）
   * @param {string} toolName - 工具名称
   * @param {object} input - 工具输入
   */
  recordCall(toolName, input) {
    const inputKey = this._buildPattern(toolName, input)
    this.recentCalls.push({ tool: toolName, inputKey, timestamp: Date.now() })

    // 限制记录�
    if (this.recentCalls.length > this.maxRecentCalls) {
      this.recentCalls = this.recentCalls.slice(-this.maxRecentCalls)
    }
  }

  /**
   * 检�?doom loop
   * @param {string} toolName - 工具名称
   * @param {object} input - 工具输入
   * @returns {{ detected: boolean, count: number }}
   */
  checkDoomLoop(toolName, input) {
    const inputKey = this._buildPattern(toolName, input)
    return detectDoomLoop(toolName, inputKey, this.recentCalls, this.doomLoopThreshold)
  }

  /**
   * 清空已批准列�?   */
  clearApproved() {
    this.approved = []
  }

  /**
   * 获取状态摘�?   */
  getStatus() {
    return {
      globalRules: this.globalRuleset.length,
      agentRules: Object.fromEntries(
        Array.from(this.agentRulesets.entries()).map(([k, v]) => [k, v.length])
      ),
      approved: this.approved.length,
      pending: this.pending.size,
      recentCalls: this.recentCalls.length,
    }
  }

  /**
   * 构建匹配模式
   * @private
   */
  _buildPattern(toolName, input) {
    if (!input) return '*'

    switch (toolName) {
      case 'Bash':
      case 'bash':
        return input.command || '*'
      case 'FileRead':
      case 'FileWrite':
      case 'FileEdit':
      case 'read':
      case 'edit':
      case 'write':
        return input.file_path || input.path || '*'
      case 'Glob':
      case 'glob':
        return input.pattern || '*'
      case 'Grep':
      case 'grep':
        return input.pattern || '*'
      case 'WebFetch':
      case 'webfetch':
        return input.url || '*'
      case 'WebSearch':
      case 'websearch':
        return input.query || '*'
      case 'Agent':
      case 'task':
        return input.agent || '*'
      case 'Skill':
      case 'skill':
        return input.name || '*'
      default:
        return '*'
    }
  }
}
