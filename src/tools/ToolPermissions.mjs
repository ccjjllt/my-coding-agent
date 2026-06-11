// ============================================================
// ToolPermissions �?工具权限管理
// 权限规则、通配符匹配、权限决�?// ============================================================

import { ToolPermission } from './ToolRegistry.mjs'

/**
 * 权限决策结果
 * @typedef {Object} PermissionDecision
 * @property {boolean} allowed - 是否允许
 * @property {string} reason - 决策原因
 * @property {string} [message] - 用户可见消息
 */

/**
 * 权限规则匹配�? * - 支持精确匹配
 * - 支持通配符匹�?(mcp_*)
 * - 支持工具特定规则
 */
export class ToolPermissions {
  constructor() {
    /** @type {Map<string, string>} 规则映射 (pattern �?permission) */
    this.rules = new Map()
    /** @type {string} 默认权限 */
    this.defaultPermission = ToolPermission.ALLOW
  }

  /**
   * 从配置对象加载权限规�?   * @param {Object} config - 权限配置 { toolName: 'allow'|'deny'|'ask' }
   */
  loadFromConfig(config) {
    if (!config) return
    for (const [pattern, perm] of Object.entries(config)) {
      this.rules.set(pattern, perm)
    }
  }

  /**
   * 设置单个规则
   */
  setRule(pattern, permission) {
    this.rules.set(pattern, permission)
  }

  /**
   * 获取单个规则
   */
  getRule(pattern) {
    return this.rules.get(pattern)
  }

  /**
   * 删除规则
   */
  removeRule(pattern) {
    this.rules.delete(pattern)
  }

  /**
   * 清空所有规�?   */
  clearRules() {
    this.rules.clear()
  }

  /**
   * 设置默认权限
   */
  setDefault(permission) {
    this.defaultPermission = permission
  }

  /**
   * 检查工具权�?   * @param {string} toolName - 工具名称
   * @param {Object} [context] - 额外上下�?   * @returns {PermissionDecision}
   */
  check(toolName, context = {}) {
    // 1. 精确匹配
    const exact = this.rules.get(toolName)
    if (exact) {
      return this._makeDecision(exact, `Exact match: ${toolName}`)
    }

    // 2. 通配符匹配（最长匹配优先）
    let bestMatch = null
    let bestPattern = ''
    for (const [pattern, perm] of this.rules) {
      if (pattern.includes('*') && this._matchWildcard(pattern, toolName)) {
        if (pattern.length > bestPattern.length) {
          bestMatch = perm
          bestPattern = pattern
        }
      }
    }
    if (bestMatch) {
      return this._makeDecision(bestMatch, `Pattern match: ${bestPattern}`)
    }

    // 3. 默认权限
    return this._makeDecision(this.defaultPermission, 'Default permission')
  }

  /**
   * 批量检查工具权�?   */
  checkMultiple(toolNames) {
    const results = {}
    for (const name of toolNames) {
      results[name] = this.check(name)
    }
    return results
  }

  /**
   * 获取所有规�?   */
  getRules() {
    return Object.fromEntries(this.rules)
  }

  /**
   * 导出为配置格�?   */
  toConfig() {
    return this.getRules()
  }

  /**
   * 通配符匹�?   * @param {string} pattern - 模式 (e.g., "mcp_*")
   * @param {string} name - 工具名称
   * @returns {boolean}
   */
  _matchWildcard(pattern, name) {
    // 将通配符模式转换为正则表达�?    const regexStr = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'
    return new RegExp(regexStr).test(name)
  }

  /**
   * 创建决策结果
   */
  _makeDecision(permission, reason) {
    switch (permission) {
      case ToolPermission.ALLOW:
        return { allowed: true, reason }
      case ToolPermission.DENY:
        return { allowed: false, reason, message: `Tool denied by permission rule` }
      case ToolPermission.ASK:
        return { allowed: false, reason, message: `Tool requires user confirmation`, needsConfirm: true }
      default:
        return { allowed: true, reason: 'No rule matched' }
    }
  }
}

// 单例
let _instance = null

/**
 * 获取工具权限管理器单�? */
export function getToolPermissions() {
  if (!_instance) {
    _instance = new ToolPermissions()
  }
  return _instance
}

/**
 * 重置工具权限管理器（用于测试�? */
export function resetToolPermissions() {
  _instance = null
}
