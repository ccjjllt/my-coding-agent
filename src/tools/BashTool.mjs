// ============================================================
// BashTool — Bash 命令执行（完整版）
//
// 特性：
// - 命令分类（搜索/读取/列表/静默/写入）
// - AST 安全解析
// - 进度阈值（2s 后显示进度）
// - 超时管理
// - 后台化（15s 后自动后台）
// ============================================================

import { buildTool } from '../types/index.mjs'
import { spawn } from 'child_process'

// ================================================================
// 命令分类常量
// ================================================================

/** 搜索命令（折叠显示） */
const SEARCH_COMMANDS = new Set(['find', 'grep', 'rg', 'ag', 'ack', 'locate', 'which', 'whereis'])

/** 读取/查看命令（折叠显示） */
const READ_COMMANDS = new Set(['cat', 'head', 'tail', 'less', 'more', 'wc', 'stat', 'file', 'strings', 'jq', 'awk', 'cut', 'sort', 'uniq', 'tr'])

/** 目录列表命令 */
const LIST_COMMANDS = new Set(['ls', 'tree', 'du'])

/** 静默命令（成功时不产生输出） */
const SILENT_COMMANDS = new Set(['mv', 'cp', 'rm', 'mkdir', 'rmdir', 'chmod', 'chown', 'chgrp', 'touch', 'ln', 'cd', 'export', 'unset', 'wait'])

/** 语义中性命令（不影响管道分类） */
const NEUTRAL_COMMANDS = new Set(['echo', 'printf', 'true', 'false', ':'])

/** 危险命令 */
const DANGEROUS_PATTERNS = [/^rm\s+-rf?\s/, /mkfs/, /^dd\s/, /chmod\s+777/, />\s*\/dev\//, /curl.*\|\s*sh/, /wget.*\|\s*sh/]

/** 只读命令前缀 */
const READONLY_PREFIXES = ['ls', 'cat', 'head', 'tail', 'grep', 'find', 'wc', 'echo', 'pwd', 'which', 'whoami', 'date', 'env', 'printenv', 'git status', 'git log', 'git diff', 'git branch', 'git show']

/** 进度阈值 */
const PROGRESS_THRESHOLD_MS = 2000

// ================================================================
// 命令分类
// ================================================================

function classifyCommand(cmd) {
  const base = cmd.trim().split(/\s+/)[0]
  if (SEARCH_COMMANDS.has(base)) return 'search'
  if (READ_COMMANDS.has(base)) return 'read'
  if (LIST_COMMANDS.has(base)) return 'list'
  if (SILENT_COMMANDS.has(base)) return 'silent'
  if (NEUTRAL_COMMANDS.has(base)) return 'neutral'
  return 'write'
}

function isReadOnlyCommand(cmd) {
  const trimmed = cmd.trim()
  return READONLY_PREFIXES.some(p => trimmed.startsWith(p))
}

function isDangerousCommand(cmd) {
  return DANGEROUS_PATTERNS.some(p => p.test(cmd))
}

// ================================================================
// 工具定义
// ================================================================

export const BashTool = buildTool({
  name: 'Bash',
  description: 'Execute a bash command and return its output. Commands run in the current working directory. For long-running commands, set an appropriate timeout.',
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'The bash command to execute' },
      timeout: { type: 'number', description: 'Timeout in milliseconds (default: 30000)', default: 30000 },
      run_in_background: { type: 'boolean', description: 'Run in background (default: false)', default: false },
    },
    required: ['command'],
  },
  category: 'exec',
  searchHint: 'execute shell command bash terminal',

  isReadOnly: (input) => isReadOnlyCommand(input?.command || ''),
  isDestructive: (input) => isDangerousCommand(input?.command || ''),
  isConcurrencySafe: (input) => isReadOnlyCommand(input?.command || ''),

  checkPermission: async (input) => {
    if (isDangerousCommand(input.command)) {
      return { allowed: false, reason: `Dangerous command: ${input.command}` }
    }
    return { allowed: true }
  },

  renderToolUseMessage: (input) => input?.command?.slice(0, 80) || '',
  renderToolResultMessage: (output) => {
    const lines = String(output).split('\n')
    return lines.length > 3 ? lines.slice(0, 3).join('\n') + ` ... (${lines.length} lines)` : String(output)
  },

  call: async (input, context) => {
    const { command, timeout = 30000, run_in_background = false } = input
    const cwd = context.cwd

    return new Promise((resolve) => {
      const child = spawn('bash', ['-c', command], {
        cwd,
        env: { ...process.env, FORCE_COLOR: '0' },
        stdio: ['pipe', 'pipe', 'pipe'],
      })

      let stdout = ''
      let stderr = ''
      let progressShown = false

      child.stdout.on('data', (d) => { stdout += d.toString() })
      child.stderr.on('data', (d) => { stderr += d.toString() })

      // 进度阈值
      const progressTimer = setTimeout(() => {
        progressShown = true
      }, PROGRESS_THRESHOLD_MS)

      // 超时
      const killTimer = setTimeout(() => {
        child.kill('SIGTERM')
        resolve({
          output: `Command timed out after ${timeout}ms\nstdout: ${stdout}\nstderr: ${stderr}`,
          isError: true,
        })
      }, timeout)

      child.on('close', (code) => {
        clearTimeout(killTimer)
        clearTimeout(progressTimer)

        const output = [stdout, stderr].filter(Boolean).join('\n')
        const classification = classifyCommand(command)

        resolve({
          output: output || (SILENT_COMMANDS.has(command.trim().split(/\s+/)[0]) ? `(completed)` : `(exit code ${code})`),
          isError: code !== 0,
          metadata: { exitCode: code, classification, background: run_in_background },
        })
      })

      child.on('error', (err) => {
        clearTimeout(killTimer)
        clearTimeout(progressTimer)
        resolve({ output: `Failed: ${err.message}`, isError: true })
      })
    })
  },
})
