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
import { spawn, spawnSync } from 'child_process'
import { existsSync } from 'fs'
import { delimiter, isAbsolute } from 'path'
import { detectCwdEscape } from '../permissions/bashSandbox.mjs'

const IS_WINDOWS = process.platform === 'win32'

const WINDOWS_BASH_CANDIDATES = [
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe',
]

// 查 PATH 上的可执行文件。Windows 下 PATH 用 ';' 分隔，且需补全 .exe 扩展名。
function findOnPath(name, env = process.env) {
  const pathSeparator = IS_WINDOWS ? delimiter : delimiter
  const dirs = (env.PATH || env.Path || '').split(pathSeparator).filter(Boolean)
  const exts = IS_WINDOWS ? ['', '.exe', '.cmd', '.bat'] : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = dir + (dir.endsWith('/') || dir.endsWith('\\') ? '' : (IS_WINDOWS ? '\\' : '/')) + name + ext
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

// 跨平台 where/which：优先 spawnSync 系统命令，失败则回退到 PATH 手扫。
function locateExecutable(name, env = process.env) {
  try {
    const tool = IS_WINDOWS ? 'where' : 'which'
    const r = spawnSync(tool, [name], { encoding: 'utf8', windowsHide: true })
    if (r.status === 0) {
      const first = (r.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0]
      if (first) return first
    }
  } catch {}
  return findOnPath(name, env)
}

// 判定某个 bash 路径是否"真实可用"——System32\bash.exe（WSL）能跑 node 命令，
// 但 WindowsApps 的别名 stub 在直接 spawn 时会失败，需要排除。
function isUsableBash(candidate, env = process.env) {
  if (!candidate || !existsSync(candidate)) return false
  if (/WindowsApps/i.test(candidate)) return false  // 应用商店别名 stub
  return true
}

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

  if (!IS_WINDOWS) {
    // Unix: 直接用 PATH 上的 bash/sh
    const bash = locateExecutable('bash', env)
    if (bash) return { file: bash, args: ['-c', command], name: 'bash' }
    const sh = locateExecutable('sh', env)
    if (sh) return { file: sh, args: ['-c', command], name: 'sh' }
    return { file: 'sh', args: ['-c', command], name: 'sh' }
  }

  // Windows: 先查 Git bash 固定路径，再查 PATH 上的 bash（含 WSL System32\bash.exe）
  for (const candidate of WINDOWS_BASH_CANDIDATES) {
    if (isUsableBash(candidate, env)) return { file: candidate, args: ['-c', command], name: 'bash' }
  }
  const pathBash = locateExecutable('bash', env)
  if (isUsableBash(pathBash, env)) return { file: pathBash, args: ['-c', command], name: 'bash' }

  // 没有 bash 时退到 cmd.exe。注意：不要用 /s，否则引号会被 cmd 吞掉导致 node -e "..." 失效。
  const comspec = env.ComSpec || env.COMSPEC
  if (comspec) return { file: comspec, args: ['/d', '/c', command], name: 'cmd' }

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

  checkPermission: async (input, context) => {
    if (isDangerousCommand(input.command)) {
      return { allowed: false, reason: `Dangerous command: ${input.command}` }
    }
    // P1.5：cwd 沙箱。检测 cd/pushd/chdir 是否会离开工作目录。
    // 此前仅靠正则匹配 `cd / ` 等少数模式，`cd ..&&`、`pushd /`、`(cd /tmp)`
    // 都能绕过。结构化解析覆盖这些绕过路径；context.cwd 可用时即检查。
    const cwd = context?.cwd || process.cwd()
    const escape = detectCwdEscape(input.command, cwd)
    if (escape.escapes) {
      return {
        allowed: false,
        reason: `Command may leave the working directory: ${escape.reason}`,
        category: 'cwd_escape',
      }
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

    // P1.5：执行时 cwd 沙箱兜底。即便权限层被绕过（如 bypassPermissions 模式
    // 或上层未调用 checkPermission），这里仍拦截 cd 逃逸——这是结构性安全问题，
    // 不能因为权限模式宽松就放行命令跳出工作目录。
    const escape = detectCwdEscape(command, cwd || process.cwd())
    if (escape.escapes) {
      return {
        output: `Refused: ${escape.reason}`,
        isError: true,
        metadata: { rejected: true, category: 'cwd_escape', reason: escape.reason },
      }
    }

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
