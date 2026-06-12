// ============================================================
// 钩子匹配器 — 精确/通配符/正则/管道匹配
// ============================================================

/**
 * 匹配模式是否匹配查询字符串
 *
 * 支持：
 * - 精确匹配: 'Write'
 * - 管道分隔: 'Write|Edit'
 * - 通配符: '*' 或空
 * - 正则: '^Write.*'
 *
 * @param {string} pattern - 匹配模式
 * @param {string} query - 要匹配的字符串
 * @returns {boolean}
 */
export function matchesPattern(pattern, query) {
  // 空模式或通配符 — 匹配所有
  if (!pattern || pattern === '*') return true

  // 管道分隔 — 任一匹配即可
  if (pattern.includes('|')) {
    return pattern.split('|').some(p => matchesPattern(p.trim(), query))
  }

  // 通配符模式 — 包含 * 或 ?
    if (pattern.includes('*') || pattern.includes('?')) {
    const regexStr = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')
    try {
      return new RegExp(`^${regexStr}$`).test(query)
    } catch {
      return pattern === query
    }
  }

  // 正则模式 — 以 ^ 开头或包含正则特殊字符
  if (pattern.startsWith('^') || /[.+?${}()|[\]\\]/.test(pattern)) {
    try {
      return new RegExp(pattern).test(query)
    } catch {
      return pattern === query
    }
  }

  // 精确匹配
  return pattern === query
}

/**
 * 从钩子配置中查找匹配的钩子
 *
 * @param {Array} matchers - 钩子匹配器数组
 * @param {string} matchQuery - 匹配查询（如工具名）
 * @returns {Array} 匹配的钩子列表
 */
export function findMatchingHooks(matchers, matchQuery) {
  const matched = []

  for (const matcher of matchers) {
    if (matchesPattern(matcher.matcher, matchQuery)) {
      matched.push(...matcher.hooks)
    }
  }

  return matched
}

/**
 * 评估 `if` 条件
 *
 * 条件格式：
 * - 'Bash(git *)' — 匹配 Bash 工具且输入匹配 git *
 * - 'FileRead' — 匹配 FileRead 工具
 * - '*' — 始终匹配
 *
 * @param {string} condition - 条件字符串
 * @param {string} toolName - 工具名
 * @param {object} input - 工具输入
 * @returns {boolean}
 */
export function evaluateIfCondition(condition, toolName, input) {
  if (!condition || condition === '*') return true

  // 提取工具名和内容模式
  const match = condition.match(/^(\w+)(?:\((.+)\))?$/)
  if (!match) return true

  const [, expectedTool, contentPattern] = match

  // 检查工具名
  if (!matchesPattern(expectedTool, toolName)) return false

  // 如果有内容模式，检查输入
  if (contentPattern && input) {
    const inputStr = typeof input.command === 'string'
      ? input.command
      : JSON.stringify(input)

    return matchesPattern(contentPattern, inputStr)
  }

  return true
}
