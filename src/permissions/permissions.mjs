// ============================================================
// 权限决策引擎 — 6 层安检的 "安全大脑"（核心重点）
// ============================================================

import { allow, deny, ask } from './PermissionResult.mjs'
import { bashToolHasPermission, getSuggestedRules } from './bashPermissions.mjs'
import { checkPathSafety } from './filesystem.mjs'
import { isAutoModeAllowlistedTool } from './classifierDecision.mjs'
import { findMatchingRule } from './shellRuleMatching.mjs'
import { createDenialTrackingState, recordDenial, recordSuccess, shouldFallbackToPrompting } from './denialTracking.mjs'
import { fromConfig, PermissionAction } from './PermissionRules.mjs'
import { checkPermission as evaluateConfiguredPermission, checkExternalDirectory } from './PermissionEvaluator.mjs'
import { permissionModeFromString } from './PermissionMode.mjs'

/**
 * @typedef {Object} PermissionContextConfig
 * @property {string} mode - 权限模式
 * @property {Array} [allowRules] - 允许规则
 * @property {Array} [denyRules] - 拒绝规则
 * @property {Array} [askRules] - 询问规则
 * @property {string} [cwd] - 工作目录
 * @property {string[]} [allowedDirectories] - 允许的目录
 */

/**
 * 权限上下文 — 管理所有权限规则和状态
 */
export class PermissionContext {
  /**
   * @param {string} mode - 权限模式
   * @param {object} [options] - 配置选项
   */
  constructor(mode = 'default', options = {}) {
    this.mode = permissionModeFromString(mode)
    this.options = options

    /** @type {Array} 允许规则 */
    this.allowRules = options.allowRules || []

    /** @type {Array} 拒绝规则 */
    this.denyRules = options.denyRules || []

    /** @type {Array} 询问规则 */
    this.askRules = options.askRules || []

    /** @type {string} 工作目录 */
    this.cwd = options.cwd || process.cwd()

    /** @type {string[]} 允许的目录 */
    this.allowedDirectories = options.allowedDirectories || []

    /** @type {Array} 从 mimocode/chovy 配置解析出的规则 */
    this.configRuleset = options.configRuleset || fromConfig(options.permission || options.permissionConfig || {})

    /** @type {Map<string, boolean>} 缓存的权限决策 */
    this.decisions = new Map()

    /** @type {Object} 拒绝熔断器状态 */
    this.denialState = createDenialTrackingState()
  }

  /**
   * 获取允许规则
   * @returns {Array}
   */
  getAllowRules() {
    return this.allowRules
  }

  /**
   * 获取拒绝规则
   * @returns {Array}
   */
  getDenyRules() {
    return this.denyRules
  }

  /**
   * 获取询问规则
   * @returns {Array}
   */
  getAskRules() {
    return this.askRules
  }

  getConfigRuleset() {
    return this.configRuleset
  }

  loadPermissionConfig(permissionConfig) {
    this.configRuleset = fromConfig(permissionConfig)
  }

  /**
   * 添加允许规则
   * @param {object} rule
   */
  addAllowRule(rule) {
    this.allowRules.push(rule)
  }

  /**
   * 添加拒绝规则
   * @param {object} rule
   */
  addDenyRule(rule) {
    this.denyRules.push(rule)
  }

  /**
   * 记录一次成功
   */
  recordSuccess() {
    this.denialState = recordSuccess(this.denialState)
  }

  /**
   * 记录一次拒绝
   */
  recordDenial() {
    this.denialState = recordDenial(this.denialState)
  }

  /**
   * 检查工具调用是否有权限
   *
   * 六层安检流程：
   * 1. 工具级规则（deny → ask → checkPermissions → 安全检查）
   * 2. 权限模式过滤（bypass → 放行，dontAsk → 拒绝）
   * 3. 模式转换（dontAsk + ask → 拒绝）
   * 4. Auto 模式分类器
   * 5. 用户钩子（待实现）
   * 6. 用户交互
   *
   * @param {object} tool - 工具定义
   * @param {object} input - 工具输入
   * @param {object} [context] - 额外上下文
   * @returns {Promise<{allowed: boolean, reason?: string, message?: string}>}
   */
  async check(tool, input, context = {}) {
    const toolName = tool.name
    let configuredAllow = false
    let forcedConfirmation = null

    // 配置文件权限规则：最后匹配优先，ask 继续进入交互/模式层。
    if (this.configRuleset.length > 0) {
      const configured = evaluateConfiguredPermission(toolName, input, this.configRuleset)
      if (configured.action === PermissionAction.DENY) {
        this.recordDenial()
        return {
          allowed: false,
          reason: 'config_deny',
          message: `Configured permission denied ${toolName}: ${configured.reason}`,
        }
      }
      if (configured.action === PermissionAction.ALLOW) {
        configuredAllow = true
      }

      const path = input?.file_path || input?.path || input?.notebook_path
      if (path) {
        const external = checkExternalDirectory(path, this.cwd, this.configRuleset)
        if (external.action === PermissionAction.DENY) {
          this.recordDenial()
          return {
            allowed: false,
            reason: 'external_directory',
            message: `Configured permission denied access outside the workspace: ${path}`,
          }
        }
      }
    }

    if (toolName === 'FileRead') {
      const filePath = input?.file_path || input?.path
      if (filePath) {
        const external = checkExternalDirectory(filePath, this.cwd, this.configRuleset)
        if (external.action === PermissionAction.DENY) {
          this.recordDenial()
          return {
            allowed: false,
            reason: 'external_directory',
            message: `Configured permission denied reading outside the workspace: ${filePath}`,
          }
        }
        if (external.action === PermissionAction.ASK) {
          forcedConfirmation = {
            reason: 'external_directory',
            message: `Confirmation required to read outside the workspace: ${filePath}`,
          }
        }
      }
    }

    // ─────────────────────────────────────────
    // 第 1 层：工具级规则
    // ─────────────────────────────────────────

    // 1a. 检查 deny 规则
    const denyMatch = findMatchingRule(toolName, this.denyRules, toolName)
    if (denyMatch) {
      this.recordDenial()
      return {
        allowed: false,
        reason: 'deny_rule',
        message: `Denied by rule: ${toolName}`,
      }
    }

    // 1b. 检查 ask 规则
    const askMatch = findMatchingRule(toolName, this.askRules, toolName)
    if (askMatch) {
      forcedConfirmation = {
        reason: 'ask_rule',
        message: `User confirmation required: ${toolName}`,
      }
    }

    // 1c. 工具自身的安全检查
    if (tool.checkPermission) {
      const result = await tool.checkPermission(input)
      if (result && !result.allowed) {
        // 1d. 工具拒绝 — 对所有模式免疫
        this.recordDenial()
        return {
          allowed: false,
          reason: 'tool_check',
          message: result.reason || `Tool ${toolName} rejected execution`,
        }
      }
    }

    // 1e. Bash 命令的精细权限检查（对所有模式免疫）
    if (toolName === 'Bash' && input?.command) {
      const bashResult = bashToolHasPermission(input.command, this)
      if (bashResult.behavior === 'deny') {
        this.recordDenial()
        return {
          allowed: false,
          reason: 'bash_check',
          message: bashResult.message,
        }
      }
      if (bashResult.behavior === 'ask' && this.mode !== 'bypassPermissions') {
        forcedConfirmation = {
          reason: 'bash_ask',
          message: bashResult.message || `User confirmation required: ${toolName}`,
        }
      }
    }

    // 1f. 文件路径安全检查（对所有模式免疫）
    if (['FileWrite', 'FileEdit', 'NotebookEdit'].includes(toolName)) {
      const filePath = input?.file_path || input?.path
      if (filePath) {
        const safety = checkPathSafety(filePath, this.cwd)
        if (!safety.safe) {
          this.recordDenial()
          return {
            allowed: false,
            reason: 'safety_check',
            message: safety.message,
          }
        }
      }
    }

    // ─────────────────────────────────────────
    // 第 2 层：权限模式过滤
    // ─────────────────────────────────────────

    // 2a. bypassPermissions 模式 — 几乎全部放行
    if (this.mode === 'bypassPermissions') {
      this.recordSuccess()
      return { allowed: true, reason: 'bypass' }
    }

    // ─────────────────────────────────────────
    // 第 3 层：模式转换
    // ─────────────────────────────────────────

    // dontAsk 模式 — 需确认的操作直接拒绝
    if (this.mode === 'dontAsk') {
      if (!tool.isReadOnly || !tool.isReadOnly(input)) {
        this.recordDenial()
        return {
          allowed: false,
          reason: 'dontAsk',
          message: `dontAsk mode denied non-read-only operation: ${toolName}`,
        }
      }
    }

    // plan 模式 — 只能看不能改
    if (this.mode === 'plan') {
      if (!tool.isReadOnly || !tool.isReadOnly(input)) {
        this.recordDenial()
        return {
          allowed: false,
          reason: 'plan_mode',
          message: `Plan mode does not allow mutating operation: ${toolName}`,
        }
      }
    }

    if (forcedConfirmation) {
      return {
        allowed: false,
        reason: forcedConfirmation.reason,
        message: forcedConfirmation.message,
        suggestions: getSuggestedRules(input?.command || ''),
      }
    }

    // 3c. 检查 allow 规则。显式确认和模式限制已经在上方处理。
    const allowMatch = findMatchingRule(toolName, this.allowRules, toolName)
    if (allowMatch) {
      this.recordSuccess()
      return { allowed: true, reason: 'allow_rule' }
    }

    if (configuredAllow) {
      this.recordSuccess()
      return { allowed: true, reason: 'config_allow' }
    }

    // ─────────────────────────────────────────
    // 第 4 层：Auto 模式分类器
    // ─────────────────────────────────────────

    if (this.mode === 'auto') {
      // 4a. 安全工具白名单
      if (isAutoModeAllowlistedTool(toolName)) {
        this.recordSuccess()
        return { allowed: true, reason: 'auto_allowlisted' }
      }

      // 4b. 只读操作
      if (tool.isReadOnly && tool.isReadOnly(input)) {
        this.recordSuccess()
        return { allowed: true, reason: 'auto_readonly' }
      }

      // 4c. acceptEdits 快路径
      if (['FileWrite', 'FileEdit', 'NotebookEdit'].includes(toolName)) {
        const filePath = input?.file_path || input?.path
        if (filePath) {
          const safety = checkPathSafety(filePath, this.cwd)
          if (safety.safe) {
            this.recordSuccess()
            return { allowed: true, reason: 'auto_accept_edits' }
          }
        }
      }

      // 4d. 熔断检查
      if (shouldFallbackToPrompting(this.denialState)) {
        // 回退到用户确认
        return {
          allowed: false,
          reason: 'auto_circuit_breaker',
          message: 'Auto mode circuit breaker: too many denials, manual confirmation required',
        }
      }

      // 4e. 默认拒绝（Auto 模式下的安全策略）
      this.recordDenial()
      return {
        allowed: false,
        reason: 'auto_default_deny',
        message: `Auto mode denied ${toolName}: not allowlisted`,
      }
    }

    // ─────────────────────────────────────────
    // 第 5-6 层：用户交互
    // ─────────────────────────────────────────

    // acceptEdits 模式 — 文件操作自动通过
    if (this.mode === 'acceptEdits') {
      if (['FileWrite', 'FileEdit', 'NotebookEdit'].includes(toolName)) {
        const filePath = input?.file_path || input?.path
        if (filePath) {
          const safety = checkPathSafety(filePath, this.cwd)
          if (safety.safe) {
            this.recordSuccess()
            return { allowed: true, reason: 'acceptEdits' }
          }
        }
      }
    }

    // 只读操作始终允许
    if (tool.isReadOnly && tool.isReadOnly(input)) {
      this.recordSuccess()
      return { allowed: true, reason: 'readonly' }
    }

    // 需要用户确认
    if (context.autoApprove) {
      this.recordSuccess()
      return { allowed: true, reason: 'auto_approve' }
    }

    // 返回需要询问的状态
    return {
      allowed: false,
      reason: 'needs_confirmation',
      message: `User confirmation required: ${toolName}`,
      suggestions: getSuggestedRules(input?.command || ''),
    }
  }

  /**
   * 更新权限模式
   * @param {string} newMode
   */
  setMode(newMode) {
    this.mode = permissionModeFromString(newMode)
  }

  /**
   * 获取当前状态摘要
   * @returns {object}
   */
  getStatus() {
    return {
      mode: this.mode,
      allowRules: this.allowRules.length,
      denyRules: this.denyRules.length,
      askRules: this.askRules.length,
      denialState: this.denialState,
    }
  }
}
