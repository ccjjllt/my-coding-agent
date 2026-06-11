// ============================================================
// 钩子执行管线 — executeHooks 核心引擎
// ============================================================

import { findMatchingHooks, evaluateIfCondition } from './hookMatcher.mjs'
import { execCommandHook, execHttpHook, execCallbackHook, parseHookDecision } from './hookExecutor.mjs'
import { getHooksForEvent, loadHooksConfig } from './hooksConfig.mjs'
import { EVENT_MATCH_QUERY } from './hookEvents.mjs'

/**
 * 聚合钩子结果
 *
 * 权限优先级：deny > ask > allow > passthrough
 *
 * @param {Array} results - 单个钩子结果数组
 * @returns {{behavior: string, message?: string, results: Array}}
 */
function aggregateResults(results) {
  let behavior = 'passthrough'
  let message = ''

  for (const result of results) {
    const decision = parseHookDecision(result)

    switch (decision.behavior) {
      case 'deny':
        behavior = 'deny'
        message = decision.message || message
        break
      case 'ask':
        if (behavior !== 'deny') {
          behavior = 'ask'
          message = decision.message || message
        }
        break
      case 'allow':
        if (behavior === 'passthrough') {
          behavior = 'allow'
        }
        break
    }
  }

  return { behavior, message, results }
}

/**
 * 执行钩子管线
 *
 * 流程：
 * 1. 加载钩子配置
 * 2. 匹配钩子
 * 3. 评估 if 条件
 * 4. 并行执行所有匹配的钩子
 * 5. 聚合结果
 *
 * @param {string} event - 事件名
 * @param {object} input - 钩子输入
 * @param {object} [options] - 选项
 * @param {string} [options.cwd] - 工作目录
 * @param {string} [options.matchQuery] - 匹配查询
 * @param {number} [options.timeoutMs] - 超时
 * @returns {Promise<{behavior: string, message?: string, results: Array}>}
 */
export async function executeHooks(event, input, options = {}) {
  const cwd = options.cwd || process.cwd()
  const matchQuery = options.matchQuery || input[EVENT_MATCH_QUERY[event]] || ''

  // 1. 加载钩子配置
  const config = loadHooksConfig(cwd)
  const matchers = config[event] || []

  if (matchers.length === 0) {
    return { behavior: 'passthrough', results: [] }
  }

  // 2. 匹配钩子
  const matchedHooks = findMatchingHooks(matchers, matchQuery)

  if (matchedHooks.length === 0) {
    return { behavior: 'passthrough', results: [] }
  }

  // 3. 评估 if 条件 + 过滤
  const eligibleHooks = matchedHooks.filter(hook => {
    // if 条件
    if (hook.if) {
      return evaluateIfCondition(hook.if, input.tool_name || '', input)
    }
    return true
  })

  if (eligibleHooks.length === 0) {
    return { behavior: 'passthrough', results: [] }
  }

  // 4. 并行执行所有钩子
  const results = await Promise.all(
    eligibleHooks.map(hook => executeSingleHook(hook, input, { cwd, timeoutMs: options.timeoutMs }))
  )

  // 5. 聚合结果
  return aggregateResults(results)
}

/**
 * 执行单个钩子
 *
 * @param {object} hook - 钩子配置
 * @param {object} input - 输入
 * @param {object} options - 选项
 * @returns {Promise<object>}
 */
async function executeSingleHook(hook, input, options) {
  const hookInput = {
    ...input,
    _hook: {
      event: input._event,
      timestamp: new Date().toISOString(),
    },
  }

  try {
    switch (hook.type) {
      case 'command':
        return await execCommandHook(hook, hookInput, options)

      case 'http':
        return await execHttpHook(hook, hookInput, options)

      case 'callback':
        return await execCallbackHook(hook, hookInput)

      default:
        return {
          outcome: 'error',
          message: `未知钩子类型: ${hook.type}`,
        }
    }
  } catch (err) {
    return {
      outcome: 'error',
      message: err.message,
    }
  }
}

// ─────────────────────────────────────────────
// 事件特定的执行器
// ─────────────────────────────────────────────

/**
 * 执行 PreToolUse 钩子
 *
 * @param {string} toolName - 工具名
 * @param {object} input - 工具输入
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runPreToolUseHooks(toolName, input, options = {}) {
  return executeHooks('PreToolUse', {
    ...input,
    tool_name: toolName,
    _event: 'PreToolUse',
  }, {
    ...options,
    matchQuery: toolName,
  })
}

/**
 * 执行 PostToolUse 钩子
 *
 * @param {string} toolName - 工具名
 * @param {object} input - 工具输入
 * @param {object} output - 工具输出
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runPostToolUseHooks(toolName, input, output, options = {}) {
  return executeHooks('PostToolUse', {
    tool_name: toolName,
    input,
    output,
    _event: 'PostToolUse',
  }, {
    ...options,
    matchQuery: toolName,
  })
}

/**
 * 执行 PostToolUseFailure 钩子
 *
 * @param {string} toolName - 工具名
 * @param {object} input - 工具输入
 * @param {object} error - 错误信息
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runPostToolUseFailureHooks(toolName, input, error, options = {}) {
  return executeHooks('PostToolUseFailure', {
    tool_name: toolName,
    input,
    error: error.message || String(error),
    error_type: error.name || 'Error',
    _event: 'PostToolUseFailure',
  }, {
    ...options,
    matchQuery: toolName,
  })
}

/**
 * 执行 PermissionRequest 钩子
 *
 * @param {string} toolName - 工具名
 * @param {object} input - 工具输入
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runPermissionRequestHooks(toolName, input, options = {}) {
  return executeHooks('PermissionRequest', {
    tool_name: toolName,
    input,
    _event: 'PermissionRequest',
  }, {
    ...options,
    matchQuery: toolName,
  })
}

/**
 * 执行 PermissionDenied 钩子
 *
 * @param {string} toolName - 工具名
 * @param {string} reason - 拒绝原因
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runPermissionDeniedHooks(toolName, reason, options = {}) {
  return executeHooks('PermissionDenied', {
    tool_name: toolName,
    reason,
    _event: 'PermissionDenied',
  }, {
    ...options,
    matchQuery: toolName,
  })
}

/**
 * 执行 UserPromptSubmit 钩子
 *
 * @param {string} prompt - 用户输入
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runUserPromptSubmitHooks(prompt, options = {}) {
  return executeHooks('UserPromptSubmit', {
    prompt,
    source: 'user',
    _event: 'UserPromptSubmit',
  }, options)
}

/**
 * 执行 SessionStart 钩子
 *
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runSessionStartHooks(options = {}) {
  return executeHooks('SessionStart', {
    source: 'session',
    _event: 'SessionStart',
  }, options)
}

/**
 * 执行 SessionEnd 钩子
 *
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runSessionEndHooks(options = {}) {
  return executeHooks('SessionEnd', {
    source: 'session',
    _event: 'SessionEnd',
  }, {
    ...options,
    timeoutMs: 1_500, // 1.5 秒超时
  })
}

/**
 * 执行 Stop 钩子
 *
 * @param {object} options
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function runStopHooks(options = {}) {
  return executeHooks('Stop', {
    source: 'agent',
    _event: 'Stop',
  }, options)
}
