// ============================================================
// Bash 权限系统 — 命令级精细权限控制
// ============================================================

import { checkDangerousPatterns, isReadOnlyCommand } from './dangerousPatterns.mjs'
import { matchWildcardPattern, parsePermissionRule, findMatchingRule } from './shellRuleMatching.mjs'

/**
 * 安全的环境变量白名单
 */
const SAFE_ENV_VARS = new Set([
  'NODE_ENV', 'GOOS', 'GOARCH', 'CGO_ENABLED',
  'RUST_BACKTRACE', 'RUST_LOG',
  'PYTHONUNBUFFERED', 'PYTHONDONTWRITEBYTECODE',
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE',
  'TERM', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR',
  'TZ',
  'ANTHROPIC_API_KEY',
])

/**
 * 安全的 wrapper 命令前缀（在匹配规则前剥离）
 */
const SAFE_WRAPPER_PATTERNS = [
  /^timeout\s+(?:--[a-z-]+\s+)*\d+[smhd]?\s+/,
  /^time\s+(?:--\s+)?/,
  /^nice(?:\s+-n\s+-?\d+|\s+-\d+)?\s+(?:--\s+)?/,
  /^stdbuf(?:\s+-[ioe][LN0-9]+)+\s+(?:--\s+)?/,
  /^nohup\s+(?:--\s+)?/,
]

/**
 * 最大子命令数量（超过则标记为不安全）
 */
const MAX_SUBCOMMANDS = 50

/**
 * 命令前缀匹配表
 * 格式: { prefix: { behavior, description } }
 */
const COMMAND_PREFIX_RULES = {
  // 只读命令 — 自动允许
  'ls': { behavior: 'allow', description: '列出目录' },
  'cat': { behavior: 'allow', description: '读取文件' },
  'head': { behavior: 'allow', description: '读取文件头部' },
  'tail': { behavior: 'allow', description: '读取文件尾部' },
  'find': { behavior: 'allow', description: '搜索文件' },
  'grep': { behavior: 'allow', description: '搜索内容' },
  'rg': { behavior: 'allow', description: 'ripgrep 搜索' },
  'git status': { behavior: 'allow', description: 'Git 状态' },
  'git log': { behavior: 'allow', description: 'Git 日志' },
  'git diff': { behavior: 'allow', description: 'Git 差异' },
  'git show': { behavior: 'allow', description: 'Git 显示' },
  'git branch': { behavior: 'allow', description: 'Git 分支' },
  'pwd': { behavior: 'allow', description: '当前目录' },
  'echo': { behavior: 'allow', description: '输出文本' },
  'which': { behavior: 'allow', description: '查找命令' },
  'wc': { behavior: 'allow', description: '统计' },
  'tree': { behavior: 'allow', description: '目录树' },

  // 危险命令 — 自动拒绝
  'rm -rf /': { behavior: 'deny', description: '删除根目录' },
  'mkfs': { behavior: 'deny', description: '格式化文件系统' },
  'dd if=': { behavior: 'deny', description: '直接磁盘操作' },
  ':(){:|:&};:': { behavior: 'deny', description: 'fork 炸弹' },

  // 需要确认的命令
  'npm publish': { behavior: 'ask', description: '发布 npm 包' },
  'yarn publish': { behavior: 'ask', description: '发布 npm 包' },
  'git push': { behavior: 'ask', description: '推送 Git' },
  'git push --force': { behavior: 'deny', description: '强制推送' },
  'git push -f': { behavior: 'deny', description: '强制推送' },
}

/**
 * 剥离安全 wrapper 前缀
 * @param {string} command
 * @returns {string}
 */
function stripSafeWrappers(command) {
  let stripped = command
  for (const pattern of SAFE_WRAPPER_PATTERNS) {
    stripped = stripped.replace(pattern, '')
  }
  return stripped.trim()
}

/**
 * 分割复合命令（管道、&&、||、;）
 * @param {string} command
 * @returns {string[]}
 */
function splitCompoundCommand(command) {
  // 简化版：按 && || ; | 分割
  const parts = command.split(/\s*(?:&&|\|\||[;|]|(?<!&)&(?!&))\s*/)
  return parts.filter(p => p.trim().length > 0)
}

function hasCommandSubstitution(command) {
  return /\$\s*\(/.test(command) || /`[^`]+`/.test(command)
}

function hasProcessSubstitution(command) {
  return /[<>]\s*\(/.test(command)
}

/**
 * 检查环境变量赋值是否安全
 * @param {string} command
 * @returns {{safe: boolean, envVars: string[]}}
 */
function checkEnvVars(command) {
  const envVarPattern = /([A-Z_][A-Z0-9_]*)=/g
  const envVars = []
  let match

  while ((match = envVarPattern.exec(command)) !== null) {
    envVars.push(match[1])
  }

  const unsafe = envVars.filter(v => !SAFE_ENV_VARS.has(v))
  return {
    safe: unsafe.length === 0,
    envVars,
    unsafeVars: unsafe,
  }
}

/**
 * 检查命令是否包含输出重定向
 * @param {string} command
 * @returns {boolean}
 */
function hasOutputRedirection(command) {
  // 检查 > >> < 但排除 << (heredoc)
  return />\s*[^>]/.test(command) || /\|\s*tee\b/.test(command)
}

function matchesCommandPrefix(command, prefix) {
  return command === prefix || command.startsWith(`${prefix} `)
}

/**
 * Bash 命令权限检查主函数
 *
 * 检查流程：
 * 1. 危险模式检测（自动拒绝）
 * 2. 只读命令检测（自动允许）
 * 3. 命令前缀匹配
 * 4. 环境变量检查
 * 5. 输出重定向检查
 * 6. 复合命令分割检查
 * 7. 默认行为
 *
 * @param {string} command - Bash 命令
 * @param {object} [permissionCtx] - 权限上下文
 * @returns {{behavior: 'allow'|'deny'|'ask', message?: string, reason?: string}}
 */
export function bashToolHasPermission(command, permissionCtx) {
  const stripped = stripSafeWrappers(command)
  let explicitAllowMatch = null

  // 1. 危险模式检测
  const danger = checkDangerousPatterns(stripped)
  if (danger.dangerous) {
    return {
      behavior: 'deny',
      message: `Dangerous command: ${danger.pattern}`,
      reason: `Detected dangerous ${danger.category} operation`,
    }
  }

  // 2. 显式会话/配置规则优先于只读自动放行。
  if (permissionCtx) {
    const denyMatch = findMatchingRule(stripped, permissionCtx.getDenyRules(), 'Bash')
    if (denyMatch) {
      return {
        behavior: 'deny',
        message: `Denied by rule: ${denyMatch.rule.ruleValue?.ruleContent || denyMatch.rule.ruleContent || 'Bash'}`,
        reason: 'permission rule',
      }
    }

    const askMatch = findMatchingRule(stripped, permissionCtx.getAskRules(), 'Bash')
    if (askMatch) {
      return {
        behavior: 'ask',
        message: `Confirmation required: ${askMatch.rule.ruleValue?.ruleContent || askMatch.rule.ruleContent || 'Bash'}`,
        reason: 'permission rule',
      }
    }

    explicitAllowMatch = findMatchingRule(stripped, permissionCtx.getAllowRules(), 'Bash')
  }

  // Guard compound commands and file-writing syntax before read-only auto-allow.
  const earlyEnvCheck = checkEnvVars(command)
  if (!earlyEnvCheck.safe) {
    return {
      behavior: 'ask',
      message: `Unsafe environment variables: ${earlyEnvCheck.unsafeVars.join(', ')}`,
      reason: 'environment variable is not allowlisted',
    }
  }

  if (hasCommandSubstitution(command)) {
    return {
      behavior: 'ask',
      message: 'Command contains command substitution',
      reason: 'command substitution requires confirmation',
    }
  }

  if (hasProcessSubstitution(command)) {
    return {
      behavior: 'ask',
      message: 'Command contains process substitution',
      reason: 'process substitution requires confirmation',
    }
  }

  if (hasOutputRedirection(command)) {
    return {
      behavior: 'ask',
      message: 'Command contains output redirection',
      reason: 'may modify files',
    }
  }

  const earlyParts = splitCompoundCommand(command)
  if (earlyParts.length > 1) {
    if (earlyParts.length > MAX_SUBCOMMANDS) {
      return {
        behavior: 'deny',
        message: `Command is too long: ${earlyParts.length} subcommands, max ${MAX_SUBCOMMANDS}`,
        reason: 'prevent command injection',
      }
    }

    for (const part of earlyParts) {
      const result = bashToolHasPermission(part.trim(), permissionCtx)
      if (result.behavior === 'deny') {
        return {
          behavior: 'deny',
          message: `Subcommand "${part.trim()}" denied: ${result.message || result.reason || ''}`,
          reason: result.reason,
        }
      }
      if (result.behavior === 'ask') {
        return {
          behavior: 'ask',
          message: `Subcommand "${part.trim()}" requires confirmation: ${result.message || result.reason || ''}`,
          reason: result.reason,
        }
      }
    }

    return { behavior: 'allow', reason: 'all subcommands passed permission checks' }
  }
  if (explicitAllowMatch) {
    return {
      behavior: 'allow',
      reason: 'allowed by permission rule',
    }
  }

  // 3. 只读命令检测
  if (isReadOnlyCommand(stripped)) {
    return { behavior: 'allow', reason: 'read-only command' }
  }

  // 4. 命令前缀匹配
  // 最长前缀优先：避免短前缀（如 'git push'）遮蔽更具体的规则
  // （如 'git push --force'）。按 prefix 长度降序排序后再匹配。
  const sortedPrefixes = Object.entries(COMMAND_PREFIX_RULES)
    .sort((a, b) => b[0].length - a[0].length)
  for (const [prefix, rule] of sortedPrefixes) {
    if (matchesCommandPrefix(stripped, prefix)) {
      return {
        behavior: rule.behavior,
        reason: rule.description,
      }
    }
  }

  // 5. 环境变量检查
  const envCheck = checkEnvVars(command)
  if (!envCheck.safe) {
    return {
      behavior: 'ask',
      message: `Unsafe environment variables: ${envCheck.unsafeVars.join(', ')}`,
      reason: 'environment variable is not allowlisted',
    }
  }

  // 6. 输出重定向检查
  if (hasOutputRedirection(command)) {
    return {
      behavior: 'ask',
      message: 'Command contains output redirection',
      reason: 'may modify files',
    }
  }

  // 7. 复合命令检查
  const parts = splitCompoundCommand(command)
  if (parts.length > 1) {
    if (parts.length > MAX_SUBCOMMANDS) {
      return {
        behavior: 'deny',
        message: `Command is too long: ${parts.length} subcommands, max ${MAX_SUBCOMMANDS}`,
        reason: 'prevent command injection',
      }
    }

    // 递归检查每个子命令
    for (const part of parts) {
      const result = bashToolHasPermission(part.trim(), permissionCtx)
      if (result.behavior === 'deny') {
        return {
          behavior: 'deny',
          message: `Subcommand "${part.trim()}" denied: ${result.message}`,
          reason: result.reason,
        }
      }
      if (result.behavior === 'ask') {
        return {
          behavior: 'ask',
          message: `Subcommand "${part.trim()}" requires confirmation: ${result.message}`,
          reason: result.reason,
        }
      }
    }

    return { behavior: 'allow', reason: 'all subcommands passed permission checks' }
  }

  // 默认行为：询问
  return {
    behavior: 'ask',
    message: `Unknown command: ${stripped.slice(0, 50)}`,
    reason: 'user confirmation required',
  }
}

/**
 * 获取命令的规则建议
 * @param {string} command
 * @returns {Array}
 */
export function getSuggestedRules(command) {
  const parts = command.split(/\s+/)
  const cmd = parts[0]

  // 建议允许该命令的前缀
  return [{
    type: 'addRules',
    rules: [{ toolName: 'Bash', ruleContent: `${cmd}:*` }],
    behavior: 'allow',
    destination: 'session',
  }]
}
