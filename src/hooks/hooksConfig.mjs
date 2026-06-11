// ============================================================
// 钩子配置 — 从 settings.json 加载钩子配置
// ============================================================

import { join } from 'path'
import { homedir } from 'os'
import { existsSync, readFileSync } from 'fs'
import { getSessionHooks } from './sessionHooks.mjs'

/**
 * 钩子配置来源
 */
const HOOK_SOURCES = {
  userSettings: join(homedir(), '.my-coding-agent', 'settings.json'),
  projectSettings: '.my-coding-agent/settings.json',
  localSettings: '.my-coding-agent/settings.local.json',
}

/**
 * 从 settings.json 读取钩子配置
 *
 * @param {string} source - 配置来源
 * @param {string} cwd - 工作目录
 * @returns {object} 钩子配置
 */
function loadHooksFromSource(source, cwd) {
  let filePath

  if (source === 'userSettings') {
    filePath = HOOK_SOURCES.userSettings
  } else {
    filePath = join(cwd, HOOK_SOURCES[source] || source)
  }

  if (!existsSync(filePath)) return {}

  try {
    const content = readFileSync(filePath, 'utf-8')
    const config = JSON.parse(content)
    return config.hooks || {}
  } catch {
    return {}
  }
}

/**
 * 合并多个来源的钩子配置
 *
 * 优先级：policySettings > localSettings > projectSettings > userSettings
 *
 * @param {string} cwd - 工作目录
 * @returns {object} 合并后的钩子配置
 */
export function loadHooksConfig(cwd) {
  const merged = {}

  // 按优先级合并（后加载的覆盖先加载的）
  const sources = ['userSettings', 'projectSettings', 'localSettings']

  for (const source of sources) {
    const config = loadHooksFromSource(source, cwd)

    for (const [event, matchers] of Object.entries(config)) {
      if (!merged[event]) {
        merged[event] = []
      }

      // 合并匹配器
      if (Array.isArray(matchers)) {
        for (const matcher of matchers) {
          merged[event].push({
            ...matcher,
            _source: source,
          })
        }
      }
    }
  }

  // 添加会话钩子
  for (const event of Object.keys(merged)) {
    const sessionMatchers = getSessionHooks(event)
    if (sessionMatchers.length > 0) {
      merged[event].push(...sessionMatchers.map(m => ({
        ...m,
        _source: 'session',
      })))
    }
  }

  return merged
}

/**
 * 获取指定事件的所有钩子
 *
 * @param {string} event - 事件名
 * @param {string} cwd - 工作目录
 * @returns {Array} 钩子匹配器数组
 */
export function getHooksForEvent(event, cwd) {
  const config = loadHooksConfig(cwd)
  return config[event] || []
}

/**
 * 从 settings.json 保存钩子配置
 *
 * @param {string} source - 配置来源
 * @param {object} hooks - 钩子配置
 * @param {string} cwd - 工作目录
 */
export function saveHooksConfig(source, hooks, cwd) {
  let filePath

  if (source === 'userSettings') {
    filePath = HOOK_SOURCES.userSettings
  } else {
    filePath = join(cwd, HOOK_SOURCES[source] || source)
  }

  // 读取现有配置
  let config = {}
  if (existsSync(filePath)) {
    try {
      config = JSON.parse(readFileSync(filePath, 'utf-8'))
    } catch {
      // 忽略解析错误
    }
  }

  // 更新 hooks
  config.hooks = hooks

  // 写入
  const { writeFileSync, mkdirSync } = require('fs')
  const { dirname } = require('path')

  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
}

/**
 * 验证钩子配置
 *
 * @param {object} hooks - 钩子配置
 * @returns {{valid: boolean, errors: string[]}}
 */
export function validateHooksConfig(hooks) {
  const errors = []

  for (const [event, matchers] of Object.entries(hooks)) {
    // 检查事件名
    if (!['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest',
      'PermissionDenied', 'Notification', 'UserPromptSubmit', 'SessionStart',
      'SessionEnd', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop',
      'PreCompact', 'PostCompact'].includes(event)) {
      errors.push(`未知事件: ${event}`)
    }

    // 检查匹配器
    if (!Array.isArray(matchers)) {
      errors.push(`${event}: 匹配器必须是数组`)
      continue
    }

    for (const matcher of matchers) {
      if (!matcher.hooks || !Array.isArray(matcher.hooks)) {
        errors.push(`${event}: 缺少 hooks 数组`)
        continue
      }

      for (const hook of matcher.hooks) {
        if (!hook.type) {
          errors.push(`${event}: 钩子缺少 type`)
        }

        if (hook.type === 'command' && !hook.command) {
          errors.push(`${event}: command 钩子缺少 command`)
        }

        if (hook.type === 'http' && !hook.url) {
          errors.push(`${event}: http 钩子缺少 url`)
        }

        if (hook.type === 'prompt' && !hook.prompt) {
          errors.push(`${event}: prompt 钩子缺少 prompt`)
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}
