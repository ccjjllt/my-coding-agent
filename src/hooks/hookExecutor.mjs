// ============================================================
// 钩子执行器 — command/http/callback 三种类型执行
// ============================================================

import { spawn } from 'child_process'

/**
 * 默认超时（毫秒）
 */
const DEFAULT_TIMEOUT_MS = 60_000         // 1 分钟
const TOOL_HOOK_TIMEOUT_MS = 600_000      // 10 分钟
const SESSION_END_TIMEOUT_MS = 1_500      // 1.5 秒
const HTTP_TIMEOUT_MS = 600_000           // 10 分钟

/**
 * 退出码语义
 */
export const EXIT_CODES = {
  SUCCESS: 0,           // 成功
  BLOCKING_ERROR: 2,    // 阻塞错误（阻止工具执行）
  // 其他: 非阻塞错误（仅显示给用户）
}

/**
 * 执行命令钩子
 *
 * 流程：
 * 1. 选择 shell（bash/powershell）
 * 2. 设置环境变量
 * 3. 生成子进程
 * 4. 写入 stdin（hook input JSON）
 * 5. 超时控制
 * 6. 解析 stdout JSON
 *
 * @param {object} hook - 钩子配置
 * @param {object} input - 钩子输入
 * @param {object} [options] - 选项
 * @returns {Promise<object>} 钩子结果
 */
export async function execCommandHook(hook, input, options = {}) {
  const timeout = (hook.timeout || options.timeoutMs || TOOL_HOOK_TIMEOUT_MS / 1000) * 1000
  const command = hook.command

  return new Promise((resolve) => {
    const startTime = Date.now()
    let stdout = ''
    let stderr = ''
    let resolved = false

    // 选择 shell
    const isWin = process.platform === 'win32'
    const shell = isWin ? 'powershell.exe' : (hook.shell || 'bash')
    const args = isWin
      ? ['-NoProfile', '-NonInteractive', '-Command', command]
      : ['-c', command]

    // 生成子进程
    const child = spawn(shell, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: options.cwd || process.cwd(),
        ...options.envVars,
      },
      cwd: options.cwd || process.cwd(),
    })

    // 写入 stdin
    if (child.stdin) {
      child.stdin.write(JSON.stringify(input) + '\n')
      child.stdin.end()
    }

    // 收集 stdout
    child.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    // 收集 stderr
    child.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    // 超时控制
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true
        child.kill('SIGTERM')
        resolve({
          outcome: 'timeout',
          message: `钩子超时（${timeout / 1000}秒）`,
          durationMs: Date.now() - startTime,
        })
      }
    }, timeout)

    // 进程结束
    child.on('close', (code) => {
      if (resolved) return
      resolved = true
      clearTimeout(timer)

      const durationMs = Date.now() - startTime

      // 解析 JSON 输出
      let jsonOutput = null
      try {
        jsonOutput = JSON.parse(stdout.trim())
      } catch {
        // 非 JSON 输出
      }

      // 退出码语义
      let outcome
      if (code === EXIT_CODES.SUCCESS) {
        outcome = 'success'
      } else if (code === EXIT_CODES.BLOCKING_ERROR) {
        outcome = 'blocking_error'
      } else {
        outcome = 'non_blocking_error'
      }

      resolve({
        outcome,
        exitCode: code,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        jsonOutput,
        durationMs,
      })
    })

    // 进程错误
    child.on('error', (err) => {
      if (resolved) return
      resolved = true
      clearTimeout(timer)

      resolve({
        outcome: 'error',
        message: err.message,
        durationMs: Date.now() - startTime,
      })
    })
  })
}

/**
 * 执行 HTTP 钩子
 *
 * @param {object} hook - 钩子配置
 * @param {object} input - 钩子输入
 * @param {object} [options] - 选项
 * @returns {Promise<object>} 钩子结果
 */
export async function execHttpHook(hook, input, options = {}) {
  const timeout = (hook.timeout || HTTP_TIMEOUT_MS / 1000) * 1000
  const url = hook.url

  // 解析环境变量
  const headers = {
    'Content-Type': 'application/json',
    ...interpolateHeaders(hook.headers || {}, hook.allowedEnvVars || []),
  }

  const startTime = Date.now()

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
      signal: controller.signal,
    })

    clearTimeout(timer)

    const data = await response.json().catch(() => null)

    return {
      outcome: response.ok ? 'success' : 'non_blocking_error',
      status: response.status,
      data,
      durationMs: Date.now() - startTime,
    }
  } catch (err) {
    return {
      outcome: err.name === 'AbortError' ? 'timeout' : 'error',
      message: err.message,
      durationMs: Date.now() - startTime,
    }
  }
}

/**
 * 执行回调钩子（内部使用）
 *
 * @param {object} hook - 钩子配置
 * @param {object} input - 钩子输入
 * @returns {Promise<object>}
 */
export async function execCallbackHook(hook, input) {
  const startTime = Date.now()

  try {
    const result = await hook.callback(input)
    return {
      outcome: 'success',
      result,
      durationMs: Date.now() - startTime,
    }
  } catch (err) {
    return {
      outcome: 'error',
      message: err.message,
      durationMs: Date.now() - startTime,
    }
  }
}

/**
 * 解析钩子结果的权限决策
 *
 * JSON 输出格式：
 * {"ok": true}                    → 放行
 * {"ok": false, "reason": "..."}  → 拦截
 * 无返回或超时                     → 旁路
 *
 * @param {object} result - 钩子执行结果
 * @returns {{behavior: 'allow'|'deny'|'passthrough', message?: string}}
 */
export function parseHookDecision(result) {
  // 超时或错误 — 旁路
  if (result.outcome === 'timeout' || result.outcome === 'error') {
    return { behavior: 'passthrough', message: result.message }
  }

  // JSON 输出
  if (result.jsonOutput) {
    const { ok, reason, decision, permissionDecision } = result.jsonOutput

    // 新格式: permissionDecision
    if (permissionDecision) {
      return {
        behavior: permissionDecision === 'deny' ? 'deny'
          : permissionDecision === 'ask' ? 'ask'
          : 'allow',
        message: result.jsonOutput.permissionDecisionReason || reason,
      }
    }

    // 旧格式: ok + reason
    if (typeof ok === 'boolean') {
      return {
        behavior: ok ? 'allow' : 'deny',
        message: reason,
      }
    }

    // legacy: decision
    if (decision) {
      return {
        behavior: decision === 'block' ? 'deny' : 'allow',
        message: reason,
      }
    }
  }

  // 退出码 2 — 阻塞
  if (result.exitCode === EXIT_CODES.BLOCKING_ERROR) {
    return {
      behavior: 'deny',
      message: result.stderr || '钩子阻止执行',
    }
  }

  // 退出码 0 — 放行
  if (result.exitCode === EXIT_CODES.SUCCESS) {
    return { behavior: 'allow' }
  }

  // 其他 — 旁路
  return { behavior: 'passthrough' }
}

/**
 * 插值 headers 中的环境变量
 * @param {object} headers
 * @param {string[]} allowedVars
 * @returns {object}
 */
function interpolateHeaders(headers, allowedVars) {
  const result = {}
  for (const [key, value] of Object.entries(headers)) {
    result[key] = value.replace(/\$([A-Z_][A-Z0-9_]*)/g, (_, varName) => {
      if (allowedVars.length > 0 && !allowedVars.includes(varName)) return ''
      return process.env[varName] || ''
    })
  }
  return result
}
