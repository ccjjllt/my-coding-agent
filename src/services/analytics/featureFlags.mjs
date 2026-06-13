// ============================================================
// Feature Flags — 特性门控系统
// ============================================================

import { randomUUID } from 'crypto'
import { dirname, join } from 'path'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'

/**
 * Feature flag 定义
 */
const FEATURE_FLAGS = {
  COORDINATOR_MODE: { default: false, description: '启用协调者模式' },
  PROACTIVE: { default: false, description: '启用主动模式' },
  WEB_BROWSER_TOOL: { default: false, description: '启用浏览器工具' },
  WORKFLOW_SCRIPTS: { default: false, description: '启用工作流脚本' },
  CONTEXT_COLLAPSE: { default: false, description: '启用上下文折叠' },
  REACTIVE_COMPACT: { default: false, description: '启用响应式压缩' },
  AGENT_TRIGGERS: { default: false, description: '启用 Agent 触发器' },
  KAIROS: { default: false, description: '启用 Kairos 功能' },
  SKILL_SEARCH: { default: true, description: '启用技能搜索' },
  BUDDY_SYSTEM: { default: false, description: '启用 Buddy 系统' },
}

/**
 * Flag 值存储
 * @type {Map<string, boolean>}
 */
const flagValues = new Map()

/**
 * 缓存配置路径
 * @type {string|null}
 */
let cachePath = null

function parseFeatureFlagCache(filePath) {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf-8'))
  } catch (err) {
    throw new Error(`Failed to parse feature flag cache at ${filePath}: ${err.message}`)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Feature flag cache must contain an object: ${filePath}`)
  }

  for (const [name, value] of Object.entries(parsed)) {
    if (!FEATURE_FLAGS[name]) continue
    if (typeof value !== 'boolean') {
      throw new Error(`Feature flag ${name} in ${filePath} must be a boolean`)
    }
  }

  return parsed
}

function atomicWriteFileSync(filePath, content) {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tempPath = join(dir, `.${Date.now()}-${randomUUID()}.tmp`)
  let fd
  try {
    fd = openSync(tempPath, 'w')
    writeFileSync(fd, content, 'utf-8')
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(tempPath, filePath)
    syncDirectory(dir)
  } catch (err) {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
    try { rmSync(tempPath, { force: true }) } catch {}
    throw err
  }
}

function syncDirectory(dir) {
  let fd
  try {
    fd = openSync(dir, 'r')
    fsyncSync(fd)
  } catch {
    // Some platforms/filesystems do not support opening directories for fsync.
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
  }
}

/**
 * 初始化 Feature Flags
 * @param {string} [cwd] - 工作目录
 */
export function initializeFeatureFlags(cwd) {
  // 设置默认值
  for (const [name, config] of Object.entries(FEATURE_FLAGS)) {
    // 检查环境变量
    const envKey = `FEATURE_${name.toUpperCase()}`
    const envValue = process.env[envKey]

    if (envValue !== undefined) {
      flagValues.set(name, envValue === '1' || envValue === 'true')
    } else {
      flagValues.set(name, config.default)
    }
  }

  // 从磁盘缓存加载
  cachePath = null
  if (cwd) {
    cachePath = join(cwd, '.chovy-code', 'feature-flags.json')
    loadFromCache()
  }
}

/**
 * 从磁盘缓存加载
 */
function loadFromCache() {
  if (!cachePath) return

  if (existsSync(cachePath)) {
    const cached = parseFeatureFlagCache(cachePath)
    for (const [name, value] of Object.entries(cached)) {
      if (FEATURE_FLAGS[name]) {
        flagValues.set(name, value)
      }
    }
  }
}

/**
 * 保存到磁盘缓存
 */
function saveToCache() {
  if (!cachePath) return

  try {
    atomicWriteFileSync(cachePath, JSON.stringify(Object.fromEntries(flagValues), null, 2))
  } catch (err) {
    throw new Error(`Failed to save feature flag cache at ${cachePath}: ${err.message}`)
  }
}

/**
 * 检查 Feature Flag
 * @param {string} name
 * @returns {boolean}
 */
export function feature(name) {
  if (flagValues.size === 0) {
    initializeFeatureFlags()
  }
  return flagValues.get(name) ?? FEATURE_FLAGS[name]?.default ?? false
}

/**
 * 设置 Feature Flag
 * @param {string} name
 * @param {boolean} value
 */
export function setFeature(name, value) {
  flagValues.set(name, value)
  saveToCache()
}

/**
 * 获取所有 Feature Flag 状态
 * @returns {Object<string, boolean>}
 */
export function getAllFeatures() {
  if (flagValues.size === 0) {
    initializeFeatureFlags()
  }
  return Object.fromEntries(flagValues)
}

/**
 * 获取 Feature Flag 描述
 * @returns {Object<string, {description: string, default: boolean}>}
 */
export function getFeatureDescriptions() {
  const result = {}
  for (const [name, config] of Object.entries(FEATURE_FLAGS)) {
    result[name] = {
      description: config.description,
      default: config.default,
      current: feature(name),
    }
  }
  return result
}

/**
 * 重置所有 Feature Flag 到默认值
 */
export function resetFeatures() {
  for (const [name, config] of Object.entries(FEATURE_FLAGS)) {
    flagValues.set(name, config.default)
  }
  saveToCache()
}

/**
 * 批量设置 Feature Flag
 * @param {Object<string, boolean>} flags
 */
export function setFeatures(flags) {
  for (const [name, value] of Object.entries(flags)) {
    if (FEATURE_FLAGS[name]) {
      flagValues.set(name, value)
    }
  }
  saveToCache()
}
