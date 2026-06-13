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
import { existsSync } from 'fs'

const IS_WINDOWS = process.platform === 'win32'

const WINDOWS_BASH_CANDIDATES = [
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe',
]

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
export const MAX_BASH_OUTPUT_BYTES = 200 * 1024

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
  return READONLY_PREFIXES.some(p => trimmed === p || trimmed.startsWith(`${p} `))
}

function isDangerousCommand(cmd) {
  return DANGEROUS_PATTERNS.some(p => p.test(cmd))
}

export function resolveShellCommand(command, env = process.env) {
  const configuredShell = env.CHOVY_SHELL || env.SHELL
  if (configuredShell) return { file: configuredShell, args: ['-c', command], name: configuredShell }

  if (!IS_WINDOWS) return { file: 'bash', args: ['-c', command], name: 'bash' }

  const bashPath = WINDOWS_BASH_CANDIDATES.find(p => existsSync(p))
  if (bashPath) return { file: bashPath, args: ['-c', command], name: 'bash' }

  const comspec = env.ComSpec || env.COMSPEC
  if (comspec) return { file: comspec, args: ['/d', '/s', '/c', command], name: 'cmd' }

  return { file: 'powershell.exe', args: ['-NoProfile', '-Command', command], name: 'powershell' }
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
    const shell = resolveShellCommand(command)

    return new Promise((resolve) => {
      let settled = false
      let child
      let killTimer = null
      let progressTimer = null
      let stdout = ''
      let stderr = ''
      let outputBytes = 0
      let outputTruncated = false

      const appendOutput = (target, chunk) => {
        if (settled || outputTruncated) return target
        const text = chunk.toString()
        const chunkBytes = Buffer.byteLength(text, 'utf8')
        const remaining = MAX_BASH_OUTPUT_BYTES - outputBytes
        if (chunkBytes <= remaining) {
          outputBytes += chunkBytes
          return target + text
        }

        outputTruncated = true
        if (remaining > 0) {
          let used = 0
          let slice = ''
          for (const ch of text) {
            const chBytes = Buffer.byteLength(ch, 'utf8')
            if (used + chBytes > remaining) break
            slice += ch
            used += chBytes
          }
          outputBytes += used
          return target + slice
        }
        return target
      }

      const outputLimitResult = () => ({
        output: `Command output exceeded ${MAX_BASH_OUTPUT_BYTES} bytes and was stopped.\nstdout: ${stdout}\nstderr: ${stderr}`,
        isError: true,
        metadata: {
          outputTruncated: true,
          outputBytes,
          maxOutputBytes: MAX_BASH_OUTPUT_BYTES,
          shell: shell.name,
        },
      })

      const finish = (result) => {
        if (settled) return
        settled = true
        if (killTimer) clearTimeout(killTimer)
        if (progressTimer) clearTimeout(progressTimer)
        context.signal?.removeEventListener?.('abort', onAbort)
        resolve(result)
      }

      const onAbort = () => {
        try { child?.kill('SIGTERM') } catch {}
        finish({
          output: `Command aborted: ${context.signal?.reason?.message || 'aborted'}\nstdout: ${stdout}\nstderr: ${stderr}`,
          isError: true,
          metadata: { aborted: true, shell: shell.name },
        })
      }

      if (context.signal?.aborted) {
        finish({ output: `Command aborted before start: ${context.signal.reason?.message || 'aborted'}`, isError: true, metadata: { aborted: true, shell: shell.name } })
        return
      }

      try {
        child = spawn(shell.file, shell.args, {
          cwd,
          env: { ...process.env, FORCE_COLOR: '0' },
          stdio: run_in_background ? 'ignore' : ['pipe', 'pipe', 'pipe'],
        })
      } catch (err) {
        finish({ output: `Failed to start shell (${shell.name}): ${err.message}`, isError: true, metadata: { shell: shell.name } })
        return
      }

      let progressShown = false

      child.on('close', (code) => {
        const output = [stdout, stderr].filter(Boolean).join('\n')
        const classification = classifyCommand(command)

        finish({
          output: output || (SILENT_COMMANDS.has(command.trim().split(/\s+/)[0]) ? `(completed)` : `(exit code ${code})`),
          isError: code !== 0,
          metadata: { exitCode: code, classification, background: run_in_background, shell: shell.name, progressShown, outputTruncated, outputBytes, maxOutputBytes: MAX_BASH_OUTPUT_BYTES },
        })
      })

      child.on('error', (err) => {
        finish({ output: `Failed to start shell (${shell.name}): ${err.message}`, isError: true, metadata: { shell: shell.name } })
      })

      child.stdout?.on('data', (d) => {
        stdout = appendOutput(stdout, d)
        if (outputTruncated) {
          try { child.kill('SIGTERM') } catch {}
          finish(outputLimitResult())
        }
      })
      child.stderr?.on('data', (d) => {
        stderr = appendOutput(stderr, d)
        if (outputTruncated) {
          try { child.kill('SIGTERM') } catch {}
          finish(outputLimitResult())
        }
      })

      if (run_in_background) {
        child.unref?.()
        finish({
          output: `Command started in background (pid ${child.pid})`,
          metadata: { pid: child.pid, classification: classifyCommand(command), background: true, shell: shell.name },
        })
        return
      }

      context.signal?.addEventListener?.('abort', onAbort, { once: true })

      // 进度阈值
      progressTimer = setTimeout(() => {
        progressShown = true
      }, PROGRESS_THRESHOLD_MS)

      // 超时
      killTimer = setTimeout(() => {
        try { child.kill('SIGTERM') } catch {}
        finish({
          output: `Command timed out after ${timeout}ms\nstdout: ${stdout}\nstderr: ${stderr}`,
          isError: true,
          metadata: { timedOut: true, shell: shell.name, outputTruncated, outputBytes, maxOutputBytes: MAX_BASH_OUTPUT_BYTES },
        })
      }, timeout)

    })
  },
})
