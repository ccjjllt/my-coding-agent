// ============================================================
// Shell 规则匹配 — 精确/前缀/通配符匹配
// ============================================================

/**
 * @typedef {'exact'|'prefix'|'wildcard'} ShellPermissionRuleType
 *
 * @typedef {Object} ShellPermissionRule
 * @property {ShellPermissionRuleType} type - 匹配类型
 * @property {string} command - 精确匹配命令
 * @property {string} [prefix] - 前缀匹配
 * @property {string} [pattern] - 通配符模式
 */

/**
 * 从规则字符串提取前缀
 * @param {string} permissionRule - 如 'npm', 'git push', 'Bash(npm:*)'
 * @returns {string|null}
 */
export function permissionRuleExtractPrefix(permissionRule) {
  // 提取括号内的内容
  const match = permissionRule.match(/^\w+\((.+)\)$/)
  const content = match ? match[1] : permissionRule

  // 如果有通配符，返回 null
  if (hasWildcards(content)) return null

  return content
}

/**
 * 检查模式是否包含通配符
 * @param {string} pattern
 * @returns {boolean}
 */
export function hasWildcards(pattern) {
  return pattern.includes('*') || pattern.includes('?')
}

/**
 * 通配符匹配
 * 支持 *（匹配任意字符）和 ?（匹配单个字符）
 * @param {string} pattern - 通配符模式
 * @param {string} command - 要匹配的命令
 * @param {boolean} [caseInsensitive=false]
 * @returns {boolean}
 */
export function matchWildcardPattern(pattern, command, caseInsensitive = false) {
  if (caseInsensitive) {
    pattern = pattern.toLowerCase()
    command = command.toLowerCase()
  }

  // 转换为正则表达式
  const regexStr = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&') // 转义特殊字符
    .replace(/\*/g, '.*')                    // * → .*
    .replace(/\?/g, '.')                     // ? → .

  const regex = new RegExp(`^${regexStr}$`)
  return regex.test(command)
}

/**
 * 解析权限规则字符串
 * @param {string} permissionRule - 如 'npm', 'git push:*', 'Bash(npm run:*)'
 * @returns {ShellPermissionRule}
 */
export function parsePermissionRule(permissionRule) {
  // 提取括号内容
  const toolMatch = permissionRule.match(/^\w+\((.+)\)$/)
  const content = toolMatch ? toolMatch[1] : permissionRule

  if (hasWildcards(content)) {
    return { type: 'wildcard', pattern: content }
  }

  // 检查是否为前缀匹配（以 :* 结尾）
  if (content.endsWith(':*')) {
    return { type: 'prefix', prefix: content.slice(0, -2) }
  }

  return { type: 'exact', command: content }
}

/**
 * 匹配命令是否符合规则
 * @param {string} command - 实际命令
 * @param {ShellPermissionRule} rule - 规则
 * @returns {boolean}
 */
export function matchCommand(command, rule) {
  switch (rule.type) {
    case 'exact':
      return command === rule.command

    case 'prefix':
      return command.startsWith(rule.prefix)

    case 'wildcard':
      return matchWildcardPattern(rule.pattern, command)

    default:
      return false
  }
}

function normalizeRuleValue(rule) {
  if (rule?.ruleValue) return rule.ruleValue
  if (rule?.toolName || rule?.ruleContent) return rule
  return { toolName: '*', ruleContent: rule?.ruleContent }
}

function toolNameMatches(ruleToolName, toolName) {
  if (!toolName || !ruleToolName || ruleToolName === '*') return true
  return String(ruleToolName).toLowerCase() === String(toolName).toLowerCase()
}

/**
 * 从规则列表中查找匹配的规则
 * @param {string} command - 实际命令
 * @param {Array<{ruleValue: {toolName: string, ruleContent?: string}, ruleBehavior: string}>} rules
 * @param {string} [toolName] - 当前工具名；传入时规则必须匹配该工具
 * @returns {{rule: object, matched: boolean}|null}
 */
export function findMatchingRule(command, rules, toolName) {
  for (const rule of rules) {
    const value = normalizeRuleValue(rule)
    if (!toolNameMatches(value.toolName, toolName)) continue

    const content = value.ruleContent
    if (!content) {
      // 工具级规则 - 匹配该工具的所有输入
      return { rule, matched: true }
    }

    const parsed = parsePermissionRule(content)
    if (matchCommand(command, parsed)) {
      return { rule, matched: true }
    }
  }

  return null
}

/**
 * 为精确命令生成建议规则
 * @param {string} toolName
 * @param {string} command
 * @returns {Array}
 */
export function suggestionForExactCommand(toolName, command) {
  return [{
    type: 'addRules',
    rules: [{ toolName, ruleContent: command }],
    behavior: 'allow',
    destination: 'session',
  }]
}

/**
 * 为前缀生成建议规则
 * @param {string} toolName
 * @param {string} prefix
 * @returns {Array}
 */
export function suggestionForPrefix(toolName, prefix) {
  return [{
    type: 'addRules',
    rules: [{ toolName, ruleContent: `${prefix}:*` }],
    behavior: 'allow',
    destination: 'session',
  }]
}
