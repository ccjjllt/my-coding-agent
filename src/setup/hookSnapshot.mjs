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

function readJsonObject(filePath) {
  let content
  try {
    content = readFileSync(filePath, 'utf-8')
  } catch (err) {
    throw new Error(`Failed to read hook snapshot source at ${filePath}: ${err.message}`)
  }

  let parsed
  try {
    parsed = JSON.parse(content)
  } catch (err) {
    throw new Error(`Malformed hook snapshot source at ${filePath}: ${err.message}`)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid hook snapshot source at ${filePath}: expected a JSON object`)
  }

  return parsed
}

function hooksFromSnapshotSource(source) {
  const parsed = readJsonObject(source.path)
  if (parsed.hooks === undefined) return {}
  if (!parsed.hooks || typeof parsed.hooks !== 'object' || Array.isArray(parsed.hooks)) {
    throw new Error(`Invalid hook snapshot source at ${source.path}: hooks must be an object`)
  }
  return parsed.hooks
}

/**
 * 捕获 Hook 配置快照
 *
 * 从多个来源读取 hooks 配置并合并：
 * - ~/.chovy-code/settings.json (user)
 * - .chovy-code/settings.json (project)
 * - .chovy-code/settings.local.json (local)
 *
 * @param {string} cwd - 工作目录
 * @returns {object} 快照
 */
export function captureHooksConfigSnapshot(cwd) {
  const config = {}

  const sources = [
    { name: 'user', path: join(homedir(), '.chovy-code', 'settings.json') },
    { name: 'project', path: join(cwd, '.chovy-code', 'settings.json') },
    { name: 'local', path: join(cwd, '.chovy-code', 'settings.local.json') },
  ]

  for (const source of sources) {
    if (!existsSync(source.path)) continue

    const hooks = hooksFromSnapshotSource(source)
    for (const [event, matchers] of Object.entries(hooks)) {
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
