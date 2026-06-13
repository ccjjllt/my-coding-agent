// ============================================================
// setup() — 启动初始化的核心函数
// ============================================================

import { checkNodeVersion, checkGit, getGitInfo, isGitRepo, runAllChecks } from './envCheck.mjs'
import { createSession } from './session.mjs'
import { captureHooksConfigSnapshot } from './hookSnapshot.mjs'
import { startFileWatcher } from './fileWatcher.mjs'
import { findConfiguredProvider, PROVIDERS } from '../services/providers.mjs'

/**
 * 初始化结果
 * @typedef {Object} SetupResult
 * @property {boolean} ok - 是否成功
 * @property {object} session - 会话对象
 * @property {object} gitInfo - Git 信息
 * @property {object} hookSnapshot - Hook 快照
 * @property {object} provider - 提供商信息
 * @property {string[]} warnings - 警告信息
 * @property {string[]} errors - 错误信息
 */

/**
 * setup() — 启动初始化
 *
 * 流程：
 * 1. 检查 Node.js 版本（>=20）
 * 2. 检查 Git 可用性
 * 3. 设置项目根目录和会话 ID
 * 4. 初始化会话内存
 * 5. 启动文件变更监听器
 * 6. 预获取 API Key
 * 7. 捕获 Hook 配置快照
 *
 * @param {object} params
 * @param {string} params.cwd - 工作目录
 * @param {string} [params.permissionMode] - 权限模式
 * @param {string} [params.model] - 模型
 * @param {string} [params.providerKey] - 提供商键名
 * @param {boolean} [params.enableWatcher] - 是否启用文件监听
 * @param {string} [params.sessionId] - 自定义会话 ID
 * @returns {Promise<SetupResult>}
 */
export async function setup({
  cwd,
  permissionMode = 'default',
  model,
  providerKey,
  enableWatcher = true,
  watcherOptions = {},
  sessionId,
  gitRunner,
} = {}) {
  const warnings = []
  const errors = []

  // ─────────────────────────────────────────
  // 1. 检查 Node.js 版本
  // ─────────────────────────────────────────
  const nodeCheck = checkNodeVersion()
  if (!nodeCheck.ok) {
    errors.push(nodeCheck.error)
    return { ok: false, errors, warnings }
  }

  // ─────────────────────────────────────────
  // 2. 检查 Git
  // ─────────────────────────────────────────
  const gitCheck = checkGit()
  if (!gitCheck.ok) {
    warnings.push('Git not found — version control features disabled')
  }

  // ─────────────────────────────────────────
  // 3. 获取 Git 信息
  // ─────────────────────────────────────────
  const gitInfo = getGitInfo(cwd, gitRunner ? { runGitSync: gitRunner } : {})
  if (gitInfo.error) {
    warnings.push(`Git metadata unavailable: ${gitInfo.command ? `${gitInfo.command}: ` : ''}${gitInfo.error}`)
  }

  // ─────────────────────────────────────────
  // 4. 预获取 API Key
  // ─────────────────────────────────────────
  let resolvedProvider = null

  if (providerKey && model) {
    // 使用指定的提供商
    const provider = PROVIDERS[providerKey]
    if (provider) {
      resolvedProvider = { providerKey, provider, model }
    }
  } else {
    // 自动检测
    resolvedProvider = findConfiguredProvider()
  }

  if (!resolvedProvider) {
    warnings.push('No API key configured — set in .env or pass via -k')
  }

  // ─────────────────────────────────────────
  // 5. 创建会话
  // ─────────────────────────────────────────
  const session = createSession({
    sessionId,
    cwd,
    model: resolvedProvider?.model,
    providerKey: resolvedProvider?.providerKey,
    permissionMode,
  })

  // ─────────────────────────────────────────
  // 6. 捕获 Hook 配置快照
  // ─────────────────────────────────────────
  let hookSnapshot = null
  try {
    hookSnapshot = captureHooksConfigSnapshot(cwd)
  } catch (err) {
    warnings.push(`Hook snapshot failed: ${err.message}`)
  }

  // ─────────────────────────────────────────
  // 7. 启动文件监听器
  // ─────────────────────────────────────────
  let watcher = null
  if (enableWatcher) {
    try {
      watcher = startFileWatcher(cwd, {
        ...watcherOptions,
        onError: (event) => {
          warnings.push(`File watcher ${event.kind} failed for ${event.file || event.pattern}: ${event.message}`)
        },
        onChange: (event) => {
          // 配置文件变更时重新捕获快照
          if (event.file.includes('settings.json')) {
            try {
              captureHooksConfigSnapshot(cwd)
            } catch (err) {
              warnings.push(`Hook snapshot refresh failed: ${err.message}`)
            }
          }
        },
      })
    } catch (err) {
      warnings.push(`File watcher failed: ${err.message}`)
    }
  }

  // ─────────────────────────────────────────
  // 返回结果
  // ─────────────────────────────────────────
  return {
    ok: errors.length === 0,
    session,
    gitInfo,
    hookSnapshot,
    provider: resolvedProvider,
    watcher,
    warnings,
    errors,
  }
}

/**
 * 打印启动信息
 * @param {SetupResult} result
 */
export function printStartupInfo(result) {
  const { session, gitInfo, provider, warnings } = result

  console.log('')
  console.log(`  Session: ${session.id}`)
  console.log(`  CWD:     ${session.cwd}`)

  if (gitInfo.branch) {
    console.log(`  Git:     ${gitInfo.branch} (${gitInfo.commitHash}) ${gitInfo.isClean ? '✓ clean' : '⚠ uncommitted'}`)
  }

  if (provider) {
    console.log(`  Model:   ${provider.provider.name} / ${provider.model}`)
  }

  if (warnings.length > 0) {
    console.log('')
    for (const w of warnings) {
      console.log(`  ⚠ ${w}`)
    }
  }

  console.log('')
}
