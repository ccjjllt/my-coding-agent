// ============================================================
// 文件变更监听器 — 监听配置文件和项目文件变更
// ============================================================

import { watch } from 'fs'
import { join } from 'path'
import { existsSync } from 'fs'

/**
 * 监听器管理
 */
const watchers = new Map()
const listeners = new Map()

/**
 * 监听的文件模式
 */
const WATCH_PATTERNS = [
  '.my-coding-agent/settings.json',
  '.my-coding-agent/settings.local.json',
  '.my-coding-agent/agents/',
  'CLAUDE.md',
  '.claude.md',
]

/**
 * 启动文件监听器
 *
 * @param {string} cwd - 工作目录
 * @param {object} [options]
 * @param {Function} [options.onChange] - 变更回调
 * @returns {{stop: Function, watchers: Map}}
 */
export function startFileWatcher(cwd, options = {}) {
  const { onChange } = options

  for (const pattern of WATCH_PATTERNS) {
    const filePath = join(cwd, pattern)

    if (!existsSync(filePath)) continue

    try {
      const watcher = watch(filePath, { persistent: false }, (eventType, filename) => {
        const event = {
          type: eventType,
          file: filePath,
          filename,
          timestamp: Date.now(),
        }

        // 通知监听器
        if (onChange) {
          try { onChange(event) } catch {}
        }

        // 通知注册的回调
        const callbacks = listeners.get(pattern) || []
        for (const cb of callbacks) {
          try { cb(event) } catch {}
        }
      })

      watchers.set(pattern, watcher)
    } catch {
      // 文件可能不存在或无法监听
    }
  }

  return {
    stop: () => stopAllWatchers(),
    watchers,
  }
}

/**
 * 注册文件变更监听器
 *
 * @param {string} pattern - 文件模式
 * @param {Function} callback - 回调函数
 */
export function onFileChange(pattern, callback) {
  if (!listeners.has(pattern)) {
    listeners.set(pattern, [])
  }
  listeners.get(pattern).push(callback)
}

/**
 * 停止所有监听器
 */
export function stopAllWatchers() {
  for (const [pattern, watcher] of watchers) {
    try {
      watcher.close()
    } catch {}
  }
  watchers.clear()
  listeners.clear()
}

/**
 * 获取监听器状态
 * @returns {object}
 */
export function getWatcherStatus() {
  return {
    active: watchers.size,
    patterns: Array.from(watchers.keys()),
  }
}
