// ============================================================
// 鏉冮檺鍐崇瓥寮曟搸 鈥?6 灞傚畨妫€鐨?"瀹夊叏澶ц剳"锛堟牳蹇冮噸鐐癸級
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

const CONFIRMABLE_REASONS = new Set(['needs_confirmation', 'bash_ask', 'ask_rule', 'external_directory', 'auto_circuit_breaker'])

/**
 * @typedef {Object} PermissionContextConfig
 * @property {string} mode - 鏉冮檺妯″紡
 * @property {Array} [allowRules] - 鍏佽瑙勫垯
 * @property {Array} [denyRules] - 鎷掔粷瑙勫垯
 * @property {Array} [askRules] - 璇㈤棶瑙勫垯
 * @property {string} [cwd] - 宸ヤ綔鐩綍
 * @property {string[]} [allowedDirectories] - 鍏佽鐨勭洰褰?
 */

/**
 * 鏉冮檺涓婁笅鏂?鈥?绠＄悊鎵€鏈夋潈闄愯鍒欏拰鐘舵€?
 */
export class PermissionContext {
  /**
   * @param {string} mode - 鏉冮檺妯″紡
   * @param {object} [options] - 閰嶇疆閫夐」
   */
  constructor(mode = 'default', options = {}) {
    this.mode = permissionModeFromString(mode)
    this.options = options

    /** @type {Array} 鍏佽瑙勫垯 */
    this.allowRules = options.allowRules || []

    /** @type {Array} 鎷掔粷瑙勫垯 */
    this.denyRules = options.denyRules || []

    /** @type {Array} 璇㈤棶瑙勫垯 */
    this.askRules = options.askRules || []

    /** @type {string} 宸ヤ綔鐩綍 */
    this.cwd = options.cwd || process.cwd()

    /** @type {string[]} 鍏佽鐨勭洰褰?*/
    this.allowedDirectories = options.allowedDirectories || []

    /** @type {Array} 浠?CHOVY/chovy 閰嶇疆瑙ｆ瀽鍑虹殑瑙勫垯 */
    this.configRuleset = options.configRuleset || fromConfig(options.permission || options.permissionConfig || {})

    /** @type {Map<string, boolean>} 缂撳瓨鐨勬潈闄愬喅绛?*/
    this.decisions = new Map()

    /** @type {Object} 鎷掔粷鐔旀柇鍣ㄧ姸鎬?*/
    this.denialState = createDenialTrackingState()

    this.confirmPermission = typeof options.confirmPermission === 'function' ? options.confirmPermission : null
    this.sessionApprovals = new Set()
  }

  /**
   * 鑾峰彇鍏佽瑙勫垯
   * @returns {Array}
   */
  getAllowRules() {
    return this.allowRules
  }

  /**
   * 鑾峰彇鎷掔粷瑙勫垯
   * @returns {Array}
   */
  getDenyRules() {
    return this.denyRules
  }

  /**
   * 鑾峰彇璇㈤棶瑙勫垯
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
   * 娣诲姞鍏佽瑙勫垯
   * @param {object} rule
   */
  addAllowRule(rule) {
    this.allowRules.push(rule)
  }

  /**
   * 娣诲姞鎷掔粷瑙勫垯
   * @param {object} rule
   */
  addDenyRule(rule) {
    this.denyRules.push(rule)
  }

  /**
   * 璁板綍涓€娆℃垚鍔?
   */
  recordSuccess() {
    this.denialState = recordSuccess(this.denialState)
  }

  /**
   * 璁板綍涓€娆℃嫆缁?
   */
  recordDenial() {
    this.denialState = recordDenial(this.denialState)
  }

  /**
   * 妫€鏌ュ伐鍏疯皟鐢ㄦ槸鍚︽湁鏉冮檺
   *
   * 鍏眰瀹夋娴佺▼锛?
   * 1. 宸ュ叿绾ц鍒欙紙deny 鈫?ask 鈫?checkPermissions 鈫?瀹夊叏妫€鏌ワ級
   * 2. 鏉冮檺妯″紡杩囨护锛坆ypass 鈫?鏀捐锛宒ontAsk 鈫?鎷掔粷锛?
   * 3. 妯″紡杞崲锛坉ontAsk + ask 鈫?鎷掔粷锛?
   * 4. Auto 妯″紡鍒嗙被鍣?
   * 5. 鐢ㄦ埛閽╁瓙锛堝緟瀹炵幇锛?
   * 6. 鐢ㄦ埛浜や簰
   *
   * @param {object} tool - 宸ュ叿瀹氫箟
   * @param {object} input - 宸ュ叿杈撳叆
   * @param {object} [context] - 棰濆涓婁笅鏂?
   * @returns {Promise<{allowed: boolean, reason?: string, message?: string}>}
   */
  async check(tool, input, context = {}) {
    const toolName = tool.name
    let configuredAllow = false
    let forcedConfirmation = null

    // 閰嶇疆鏂囦欢鏉冮檺瑙勫垯锛氭渶鍚庡尮閰嶄紭鍏堬紝ask 缁х画杩涘叆浜や簰/妯″紡灞傘€?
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

    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
    // 绗?1 灞傦細宸ュ叿绾ц鍒?
    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

    // 1a. 妫€鏌?deny 瑙勫垯
    const denyMatch = findMatchingRule(ruleContentKey(toolName, input), this.denyRules, toolName)
    if (denyMatch) {
      this.recordDenial()
      return {
        allowed: false,
        reason: 'deny_rule',
        message: `Denied by rule: ${toolName}`,
      }
    }

    // 1b. 妫€鏌?ask 瑙勫垯
    const askMatch = findMatchingRule(ruleContentKey(toolName, input), this.askRules, toolName)
    if (askMatch) {
      forcedConfirmation = {
        reason: 'ask_rule',
        message: `User confirmation required: ${toolName}`,
      }
    }

    // 1c. 宸ュ叿鑷韩鐨勫畨鍏ㄦ鏌?
    if (tool.checkPermission) {
      const result = await tool.checkPermission(input, context)
      if (result && !result.allowed) {
        // 1d. 宸ュ叿鎷掔粷 鈥?瀵规墍鏈夋ā寮忓厤鐤?
        this.recordDenial()
        return {
          allowed: false,
          reason: 'tool_check',
          message: result.reason || `Tool ${toolName} rejected execution`,
        }
      }
    }

    // 1e. Bash 鍛戒护鐨勭簿缁嗘潈闄愭鏌ワ紙瀵规墍鏈夋ā寮忓厤鐤級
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

    // 1f. 鏂囦欢璺緞瀹夊叏妫€鏌ワ紙瀵规墍鏈夋ā寮忓厤鐤級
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

    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
    // 绗?2 灞傦細鏉冮檺妯″紡杩囨护
    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

    // 2a. bypassPermissions 妯″紡 鈥?鍑犱箮鍏ㄩ儴鏀捐
    if (this.mode === 'bypassPermissions') {
      this.recordSuccess()
      return { allowed: true, reason: 'bypass' }
    }

    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
    // 绗?3 灞傦細妯″紡杞崲
    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

    // dontAsk 妯″紡 鈥?闇€纭鐨勬搷浣滅洿鎺ユ嫆缁?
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

    // plan 妯″紡 鈥?鍙兘鐪嬩笉鑳芥敼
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
      return await this._resolveConfirmation(tool, input, context, {
        allowed: false,
        reason: forcedConfirmation.reason,
        message: forcedConfirmation.message,
        suggestions: getSuggestedRules(input?.command || ''),
      })
    }

    // 3c. 妫€鏌?allow 瑙勫垯銆傛樉寮忕‘璁ゅ拰妯″紡闄愬埗宸茬粡鍦ㄤ笂鏂瑰鐞嗐€?
    const allowMatch = findMatchingRule(ruleContentKey(toolName, input), this.allowRules, toolName)
    if (allowMatch) {
      this.recordSuccess()
      return { allowed: true, reason: 'allow_rule' }
    }

    if (configuredAllow) {
      this.recordSuccess()
      return { allowed: true, reason: 'config_allow' }
    }

    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
    // 绗?4 灞傦細Auto 妯″紡鍒嗙被鍣?
    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

    if (this.mode === 'auto') {
      // 4a. 瀹夊叏宸ュ叿鐧藉悕鍗?
      if (isAutoModeAllowlistedTool(toolName)) {
        this.recordSuccess()
        return { allowed: true, reason: 'auto_allowlisted' }
      }

      // 4b. 鍙鎿嶄綔
      if (tool.isReadOnly && tool.isReadOnly(input)) {
        this.recordSuccess()
        return { allowed: true, reason: 'auto_readonly' }
      }

      // 4c. acceptEdits 蹇矾寰?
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

      // 4d. 鐔旀柇妫€鏌?
      if (shouldFallbackToPrompting(this.denialState)) {
        // 鍥為€€鍒扮敤鎴风‘璁?
        return await this._resolveConfirmation(tool, input, context, {
          allowed: false,
          reason: 'auto_circuit_breaker',
          message: 'Auto mode circuit breaker: too many denials, manual confirmation required',
        })
      }

      // 4e. 榛樿鎷掔粷锛圓uto 妯″紡涓嬬殑瀹夊叏绛栫暐锛?
      this.recordDenial()
      return {
        allowed: false,
        reason: 'auto_default_deny',
        message: `Auto mode denied ${toolName}: not allowlisted`,
      }
    }

    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
    // 绗?5-6 灞傦細鐢ㄦ埛浜や簰
    // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

    // acceptEdits 妯″紡 鈥?鏂囦欢鎿嶄綔鑷姩閫氳繃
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

    // 鍙鎿嶄綔濮嬬粓鍏佽
    if (tool.isReadOnly && tool.isReadOnly(input)) {
      this.recordSuccess()
      return { allowed: true, reason: 'readonly' }
    }

    // 闇€瑕佺敤鎴风‘璁?
    if (context.autoApprove) {
      this.recordSuccess()
      return { allowed: true, reason: 'auto_approve' }
    }

    // 杩斿洖闇€瑕佽闂殑鐘舵€?
    return await this._resolveConfirmation(tool, input, context, {
      allowed: false,
      reason: 'needs_confirmation',
      message: `User confirmation required: ${toolName}`,
      suggestions: getSuggestedRules(input?.command || ''),
    })
  }

  async _resolveConfirmation(tool, input, context, decision) {
    const sessionKey = confirmationCacheKey(tool.name, input, decision.reason)
    if (this.sessionApprovals.has(sessionKey)) {
      this.recordSuccess()
      return { allowed: true, reason: 'allow_session' }
    }

    if (!this.confirmPermission || !CONFIRMABLE_REASONS.has(decision.reason)) return decision

    const response = await this.confirmPermission({
      tool,
      input,
      decision,
      mode: this.mode,
      cwd: this.cwd,
      context,
    })

    const action = normalizeConfirmationAction(response)
    if (action === 'allow' || action === 'allow_session') {
      if (action === 'allow_session') this.sessionApprovals.add(sessionKey)
      if (action === 'allow_session') this.addAllowRule(ruleForToolInput(tool.name, input))
      this.recordSuccess()
      return { allowed: true, reason: action, message: response?.message || decision.message }
    }

    this.recordDenial()
    return {
      allowed: false,
      reason: action === 'deny' ? 'user_denied' : decision.reason,
      message: response?.message || decision.message,
      suggestions: decision.suggestions,
    }
  }

  /**
   * 鏇存柊鏉冮檺妯″紡
   * @param {string} newMode
   */
  setMode(newMode) {
    this.mode = permissionModeFromString(newMode)
  }

  /**
   * 鑾峰彇褰撳墠鐘舵€佹憳瑕?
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

function normalizeConfirmationAction(response) {
  if (response === true) return 'allow'
  const value = typeof response === 'string' ? response : response?.action
  if (value === 'allow' || value === 'allow_once') return 'allow'
  if (value === 'allow_session') return 'allow_session'
  return 'deny'
}

function confirmationCacheKey(toolName, input, reason) {
  return `${toolName}:${reason}:${safeStringify(input)}`
}

function safeStringify(value) {
  try {
    return JSON.stringify(value || {})
  } catch {
    return String(value)
  }
}

function ruleForToolInput(toolName, input = {}) {
  if (toolName === 'Bash' && input.command) {
    return {
      ruleBehavior: 'allow',
      ruleValue: { toolName: 'Bash', ruleContent: String(input.command) },
    }
  }
  return {
    ruleBehavior: 'allow',
    ruleValue: { toolName, ruleContent: '*' },
  }
}

/**
 * 为工具输入生成"命令样 key"，供 findMatchingRule 做内容级匹配。
 *
 * 背景：findMatchingRule(command, rules, toolName) 把首参当"命令串"对规则
 * 的 ruleContent 做 parsePermissionRule + matchCommand。之前三处调用点
 * (deny/ask/allow) 都把 toolName 当 command 传入，导致带 ruleContent 的
 * 内容级规则（如 FileWrite(/etc/*)）对非 Bash 工具永不命中——只有"无
 * content"的工具级规则会短路返回。本函数按工具从 input 派生一个命令样
 * 串，使内容级规则能正确匹配。
 *
 * @param {string} toolName
 * @param {object} input
 * @returns {string} 用于匹配的命令样 key
 */
export function ruleContentKey(toolName, input = {}) {
  // Bash：直接用命令串（保持既有行为，bashToolHasPermission 也用真实命令）
  if (toolName === 'Bash' && input.command) return String(input.command)
  // 文件类工具：用路径作为匹配 key
  const filePath = input?.file_path || input?.path || input?.notebook_path
  if (filePath) return String(filePath)
  // Agent / 子代理：用 prompt 前缀（与 PermissionEvaluator.buildPattern 对齐）
  if (toolName === 'Agent' && input?.prompt) return String(input.prompt).slice(0, 200)
  // MemoryWrite 等：用 content 前缀
  if (input?.content && typeof input.content === 'string') return input.content.slice(0, 200)
  // 兜底：工具名（等价于工具级规则）
  return toolName
}
