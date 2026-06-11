// ============================================================
// 权限规则类型 — PermissionRule + PermissionRuleValue
// ============================================================

/**
 * @typedef {'allow'|'deny'|'ask'} PermissionBehavior
 */

/**
 * @typedef {'policySettings'|'flagSettings'|'command'|'session'|'localSettings'|'userSettings'|'projectSettings'|'cliArg'} PermissionRuleSource
 */

/**
 * @typedef {Object} PermissionRuleValue
 * @property {string} toolName - 工具名（如 'Bash', 'FileRead'）
 * @property {string} [ruleContent] - 内容规则（如 'git push', 'npm publish:*'）
 */

/**
 * @typedef {Object} PermissionRule
 * @property {PermissionRuleSource} source - 规则来源
 * @property {PermissionBehavior} ruleBehavior - 行为
 * @property {PermissionRuleValue} ruleValue - 规则值
 */

/**
 * 解析规则字符串为 PermissionRuleValue
 * 格式：
 *   'ToolName'           → { toolName: 'ToolName' }
 *   'ToolName(content)'  → { toolName: 'ToolName', ruleContent: 'content' }
 *   'ToolName(*)'        → { toolName: 'ToolName' }
 *   'ToolName(\(args\))' → 转义括号
 *
 * @param {string} ruleString
 * @returns {PermissionRuleValue}
 */
export function permissionRuleValueFromString(ruleString) {
  const match = ruleString.match(/^(\w+)(?:\((.*)\))?$/)
  if (!match) {
    return { toolName: ruleString }
  }

  const [, toolName, content] = match
  if (!content || content === '*') {
    return { toolName }
  }

  // 反转义括号
  const unescaped = content
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')

  return { toolName, ruleContent: unescaped }
}

/**
 * 将 PermissionRuleValue 转为字符串
 * @param {PermissionRuleValue} ruleValue
 * @returns {string}
 */
export function permissionRuleValueToString(ruleValue) {
  if (!ruleValue.ruleContent) return ruleValue.toolName
  // 转义括号
  const escaped = ruleValue.ruleContent
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
  return `${ruleValue.toolName}(${escaped})`
}

/**
 * 转义规则内容中的括号
 * @param {string} content
 * @returns {string}
 */
export function escapeRuleContent(content) {
  return content
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
}

/**
 * 反转义规则内容中的括号
 * @param {string} content
 * @returns {string}
 */
export function unescapeRuleContent(content) {
  return content
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
}
