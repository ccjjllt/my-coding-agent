// ============================================================
// PermissionEvaluator �?权限规则评估
// 最后匹配优先、合并规则集、工具禁用检�?// ============================================================

import { resolve } from 'path'
import { wildcardMatch, isEditTool, PermissionAction } from './PermissionRules.mjs'
import { pathInWorkingPath, resolveSymlinks } from './filesystem.mjs'

/**
 * 评估权限规则
 * 最后匹配的规则优先
 *
 * @param {string} permission - 权限名称
 * @param {string} pattern - 要匹配的
   * @param {...Array} rulesets - 规则
   * @returns {{ action: string, permission: string, pattern: string }} 匹配的规�? */
export function evaluate(permission, pattern, ...rulesets) {
  const rules = rulesets.flat()

  // 从后向前查找匹配的规则（最后匹配优先）
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i]
    if (wildcardMatch(rule.permission, permission) && wildcardMatch(rule.pattern, pattern)) {
      return rule
    }
  }

  // 默认返回 ask
  return { action: PermissionAction.ASK, permission, pattern: '*' }
}

/**
 * 检查工具是否有权限
 *
 * @param {string} toolName - 工具名称
 * @param {object} input - 工具输入
 * @param {...Array} rulesets - 规则
   * @returns {{ allowed: boolean, action: string, reason: string }}
 */
export function checkPermission(toolName, input, ...rulesets) {
  // 构建匹配模式
  const pattern = buildPattern(toolName, input)

  // 规范化工具名称（小写�
  const normalizedName = toolName.toLowerCase()

  // 评估规则
  const rule = evaluate(normalizedName, pattern, ...rulesets)

  // 检查编辑工具组
  if (isEditTool(toolName)) {
    const editRule = evaluate('edit', pattern, ...rulesets)
    if (editRule.action !== PermissionAction.ASK) {
      return {
        allowed: editRule.action === PermissionAction.ALLOW,
        action: editRule.action,
        reason: `Edit group rule: ${editRule.pattern}`,
      }
    }
  }

  return {
    allowed: rule.action === PermissionAction.ALLOW,
    action: rule.action,
    reason: `Rule: ${rule.pattern}`,
  }
}

/**
 * 构建匹配模式
 * @param {string} toolName - 工具名称
 * @param {object} input - 工具输入
 * @returns {string} 匹配模式
 */
function buildPattern(toolName, input) {
  if (!input) return '*'

  // 根据工具类型构建模式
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
    case 'codesearch':
      return input.query || '*'

    case 'Agent':
    case 'task':
      return input.agent || input.prompt?.slice(0, 50) || '*'

    case 'Skill':
    case 'skill':
      return input.name || '*'

    default:
      return '*'
  }
}

/**
 * 获取禁用的工具列
   * @param {string[]} tools - 工具名称列表
 * @param {...Array} rulesets - 规则
   * @returns {Set<string>} 禁用的工具集�? */
export function getDisabledTools(tools, ...rulesets) {
  const result = new Set()

  for (const tool of tools) {
    // 规范化工具名称（小写�
    const normalizedName = tool.toLowerCase()

    // 检查工具自身名�
    const rule = evaluate(normalizedName, '*', ...rulesets)
    if (rule.pattern === '*' && rule.action === PermissionAction.DENY) {
      result.add(tool)
      continue
    }

    // 检查编辑工具组
    if (isEditTool(tool)) {
      const editRule = evaluate('edit', '*', ...rulesets)
      if (editRule.pattern === '*' && editRule.action === PermissionAction.DENY) {
        result.add(tool)
      }
    }
  }

  return result
}

/**
 * 过滤工具列表（移除禁用的工具
   * @param {Array} tools - 工具列表
 * @param {...Array} rulesets - 规则
   * @returns {Array} 过滤后的工具列表
 */
export function filterTools(tools, ...rulesets) {
  const disabled = getDisabledTools(tools.map(t => t.name || t), ...rulesets)
  return tools.filter(tool => !disabled.has(tool.name || tool))
}

/**
 * 检查外部目录访问权
   * @param {string} path - 要访问的路径
 * @param {string} cwd - 当前工作目录
 * @param {...Array} rulesets - 规则
   * @returns {{ allowed: boolean, action: string }}
 */
export function checkExternalDirectory(path, cwd, ...rulesets) {
  const root = resolve(cwd || process.cwd())
  const target = resolve(root, path)
  const realTarget = resolveSymlinks(target)

  // 如果真实路径在工作目录内，总是允许
  if (pathInWorkingPath(realTarget, root)) {
    return { allowed: true, action: PermissionAction.ALLOW }
  }

  // 检查 external_directory 规则，支持配置匹配输入路径或解析后的真实路径。
  const inputRule = evaluate('external_directory', target, ...rulesets)
  const realRule = evaluate('external_directory', realTarget, ...rulesets)
  const rule = realRule.action !== PermissionAction.ASK ? realRule : inputRule
  return {
    allowed: rule.action === PermissionAction.ALLOW,
    action: rule.action,
  }
}

/**
 * 检�?doom loop（重复工具调用）
 * @param {string} toolName - 工具名称
 * @param {string} inputKey - 输入标识（如命令字符串）
 * @param {Array} recentCalls - 最近的工具调用记录
 * @param {number} threshold - 触发阈值（默认 3
   * @returns {{ detected: boolean, count: number }}
 */
export function detectDoomLoop(toolName, inputKey, recentCalls, threshold = 3) {
  let count = 0
  for (const call of recentCalls) {
    if (call.tool === toolName && call.inputKey === inputKey) {
      count++
    }
  }
  return { detected: count >= threshold, count }
}
