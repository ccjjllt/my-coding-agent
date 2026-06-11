// ============================================================
// Hook 配置快照 — 启动时捕获，运行期间不变
// ============================================================

import { join } from 'path'
import { homedir } from 'os'
import { existsSync, readFileSync } from 'fs'

/**
 * 快照存储
 * @type {object|null}
 */
let snapshot = null

/**
 * 捕获 Hook 配置快照
 *
 * 从多个来源读取 hooks 配置并合并：
 * - ~/.my-coding-agent/settings.json (user)
 * - .my-coding-agent/settings.json (project)
 * - .my-coding-agent/settings.local.json (local)
 *
 * @param {string} cwd - 工作目录
 * @returns {object} 快照
 */
export function captureHooksConfigSnapshot(cwd) {
  const config = {}

  const sources = [
    { name: 'user', path: join(homedir(), '.my-coding-agent', 'settings.json') },
    { name: 'project', path: join(cwd, '.my-coding-agent', 'settings.json') },
    { name: 'local', path: join(cwd, '.my-coding-agent', 'settings.local.json') },
  ]

  for (const source of sources) {
    if (!existsSync(source.path)) continue

    try {
      const content = readFileSync(source.path, 'utf-8')
      const parsed = JSON.parse(content)

      if (parsed.hooks && typeof parsed.hooks === 'object') {
        for (const [event, matchers] of Object.entries(parsed.hooks)) {
          if (!config[event]) config[event] = []

          if (Array.isArray(matchers)) {
            for (const matcher of matchers) {
              config[event].push({
                ...matcher,
                _source: source.name,
              })
            }
          }
        }
      }
    } catch {
      // 忽略解析错误
    }
  }

  snapshot = {
    config,
    capturedAt: new Date().toISOString(),
    cwd,
  }

  return snapshot
}

/**
 * 获取已捕获的快照
 * @returns {object|null}
 */
export function getHooksConfigFromSnapshot() {
  return snapshot
}

/**
 * 检查是否应该禁用所有钩子
 * @returns {boolean}
 */
export function shouldDisableAllHooks() {
  if (!snapshot) return false

  // 检查 policy 设置
  const policyHooks = snapshot.config._policy
  if (policyHooks?.disableAllHooks) return true

  return false
}

/**
 * 检查是否只允许托管钩子
 * @returns {boolean}
 */
export function shouldAllowManagedHooksOnly() {
  if (!snapshot) return false

  const policyHooks = snapshot.config._policy
  return policyHooks?.allowManagedHooksOnly === true
}

/**
 * 重置快照（测试用）
 */
export function resetSnapshot() {
  snapshot = null
}
