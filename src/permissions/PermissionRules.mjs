// ============================================================
// PermissionRules �?权限规则定义和模式匹�?// 支持通配符匹配、主目录展开、细粒度规则
// ============================================================

import { homedir } from 'os'

/**
 * 权限操作
 * @enum {string}
 */
export const PermissionAction = {
  ALLOW: 'allow',
  DENY: 'deny',
  ASK: 'ask',
}

/**
 * 权限规则
 * @typedef {Object} PermissionRule
 * @property {string} permission - 权限名称（工具名或通配符）
 * @property {string} pattern - 匹配模式
 * @property {string} action - 操作 (allow/deny/ask)
 */

/**
 * 规则集类
   * @typedef {PermissionRule[]} Ruleset
 */

/**
 * 编辑工具组（共享 edit 权限�? */
const EDIT_TOOLS = ['edit', 'write', 'apply_patch', 'multiedit', 'FileEdit', 'FileWrite', 'NotebookEdit']

/**
 * 展开主目录路
   * @param {string} pattern - 模式字符
   * @returns {string} 展开后的路径
 */
export function expandHome(pattern) {
  if (pattern.startsWith('~/')) return homedir() + pattern.slice(1)
  if (pattern === '~') return homedir()
  if (pattern.startsWith('$HOME/')) return homedir() + pattern.slice(5)
  if (pattern.startsWith('$HOME')) return homedir() + pattern.slice(5)
  return pattern
}

/**
 * 通配符匹
   * - `*` 匹配零个或多个任意字
   * - `?` 精确匹配一个字
   * - 所有其他字符按字面值匹
   * 
 * @param {string} pattern - 模式字符
   * @param {string} value - 要匹配的
   * @returns {boolean} 是否匹配
 */
export function wildcardMatch(pattern, value) {
  // 转换通配符模式为正则表达�
  const regexStr = '^' + pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&') // 转义特殊字符
    .replace(/\*/g, '.*')  // * -> .*
    .replace(/\?/g, '.')   // ? -> .
    + '$'

  return new RegExp(regexStr).test(value)
}

/**
 * 从配置创建规则集
 * @param {object|string} permissionConfig - 权限配置
 * @returns {Ruleset} 规则�? */
export function fromConfig(permissionConfig) {
  if (typeof permissionConfig === 'string') {
    // 全局设置：permission: "allow"
    return [{ permission: '*', pattern: '*', action: permissionConfig }]
  }

  if (!permissionConfig || typeof permissionConfig !== 'object') {
    return []
  }

  const ruleset = []

  for (const [key, value] of Object.entries(permissionConfig)) {
    if (typeof value === 'string') {
      // 简单设置：bash: "allow"
      ruleset.push({ permission: key, action: value, pattern: '*' })
      continue
    }

    if (value && typeof value === 'object') {
      // 细粒度设置：bash: { "*": "ask", "git *": "allow" }
      for (const [pattern, action] of Object.entries(value)) {
        ruleset.push({
          permission: key,
          pattern: expandHome(pattern),
          action,
        })
      }
    }
  }

  return ruleset
}

/**
 * 合并多个规则
   * @param {...Ruleset} rulesets - 规则
   * @returns {Ruleset} 合并后的规则�? */
export function mergeRulesets(...rulesets) {
  return rulesets.flat()
}

/**
 * 创建规则
 * @param {string} permission - 权限名称
 * @param {string} pattern - 匹配模式
 * @param {string} action - 操作
 * @returns {PermissionRule}
 */
export function createRule(permission, pattern, action) {
  return { permission, pattern: expandHome(pattern), action }
}

/**
 * 创建简单规则（匹配所有）
 * @param {string} permission - 权限名称
 * @param {string} action - 操作
 * @returns {PermissionRule}
 */
export function createSimpleRule(permission, action) {
  return createRule(permission, '*', action)
}

/**
 * 检查工具是否在编辑组中
 * @param {string} toolName - 工具名称
 * @returns {boolean}
 */
export function isEditTool(toolName) {
  return EDIT_TOOLS.includes(toolName)
}

/**
 * 获取编辑工具列表
 * @returns {string[]}
 */
export function getEditTools() {
  return [...EDIT_TOOLS]
}
