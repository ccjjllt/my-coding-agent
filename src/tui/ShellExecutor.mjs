import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { c } from '../utils/ansi.mjs'
import { resolveShellCommand } from '../tools/BashTool.mjs'

export const MAX_TUI_SHELL_OUTPUT_BYTES = 1024 * 1024
export const DEFAULT_TUI_SHELL_TIMEOUT_MS = 30_000

function appendBounded(target, chunk, state) {
  if (state.outputTruncated) return target
  const text = chunk.toString()
  const bytes = Buffer.byteLength(text, 'utf8')
  const remaining = state.maxOutputBytes - state.outputBytes
  if (bytes <= remaining) {
    state.outputBytes += bytes
    return target + text
  }

  state.outputTruncated = true
  if (remaining <= 0) return target

  let used = 0
  let slice = ''
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, 'utf8')
    if (used + chBytes > remaining) break
    slice += ch
    used += chBytes
  }
  state.outputBytes += used
  return target + slice
}

export class ShellExecutor {
  constructor(cwd, options = {}) {
    this.cwd = cwd
    this.currentProcess = null
    this.timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1, options.timeoutMs) : DEFAULT_TUI_SHELL_TIMEOUT_MS
    this.maxOutputBytes = Number.isFinite(options.maxOutputBytes) ? Math.max(1, options.maxOutputBytes) : MAX_TUI_SHELL_OUTPUT_BYTES
  }

  isShellCommand(input) {
    return input.trimStart().startsWith('!')
  }

  extractCommand(input) {
    const trimmed = input.trimStart()
    if (!trimmed.startsWith('!')) return ''
    return trimmed.slice(1).trim()
  }

  async execute(command, options = {}) {
    if (typeof command !== 'string' || command.trim() === '' || command.includes('\0')) {
      return { stdout: '', stderr: 'Invalid shell command', exitCode: 1, invalidCommand: true }
    }

    return new Promise((resolve) => {
      const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1, options.timeoutMs) : this.timeoutMs
      const maxOutputBytes = Number.isFinite(options.maxOutputBytes) ? Math.max(1, options.maxOutputBytes) : this.maxOutputBytes
      const shell = resolveShellCommand(command)
      const cwd = existsSync(this.cwd) ? this.cwd : process.cwd()
      const state = { outputBytes: 0, maxOutputBytes, outputTruncated: false }
      let stdout = ''
      let stderr = ''
      let settled = false
      let timedOut = false
      let interrupted = false
      let stopRequested = false
      let timeoutTimer = null
      let forceTimer = null
      let child

      const finish = (result) => {
        if (settled) return
        settled = true
        if (timeoutTimer) clearTimeout(timeoutTimer)
        if (forceTimer) clearTimeout(forceTimer)
        if (this.currentProcess?.child === child) this.currentProcess = null
        resolve(result)
      }

      try {
        child = spawn(shell.file, shell.args, {
          cwd,
          env: { ...process.env, FORCE_COLOR: '0' },
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
      } catch (err) {
        finish({ stdout: '', stderr: err.message, exitCode: 1, shell: shell.name })
        return
      }

      const requestStop = () => {
        if (stopRequested) return
        stopRequested = true
        try { child.kill('SIGTERM') } catch {}
        forceTimer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch {}
        }, 1000)
      }

      this.currentProcess = {
        child,
        interrupt: () => {
          interrupted = true
          requestStop()
        },
      }

      child.stdout.on('data', (data) => {
        stdout = appendBounded(stdout, data, state)
        if (state.outputTruncated) requestStop()
      })

      child.stderr.on('data', (data) => {
        stderr = appendBounded(stderr, data, state)
        if (state.outputTruncated) requestStop()
      })

      child.on('close', (code) => {
        finish({
          stdout,
          stderr,
          exitCode: interrupted || timedOut || state.outputTruncated ? -1 : (code ?? 0),
          interrupted,
          timedOut,
          outputTruncated: state.outputTruncated,
          outputBytes: state.outputBytes,
          maxOutputBytes,
          shell: shell.name,
        })
      })

      child.on('error', (err) => {
        finish({ stdout, stderr: stderr || err.message, exitCode: 1, shell: shell.name })
      })

      timeoutTimer = setTimeout(() => {
        timedOut = true
        requestStop()
      }, timeoutMs)
    })
  }

  interrupt() {
    if (this.currentProcess) {
      this.currentProcess.interrupt()
      return true
    }
    return false
  }

  formatOutput(result) {
    const lines = []

    if (result.stdout.trim()) {
      const stdoutLines = result.stdout.trim().split('\n')
      for (const line of stdoutLines) {
        lines.push(`  ${line}`)
      }
    }

    if (result.stderr.trim()) {
      const stderrLines = result.stderr.trim().split('\n')
      for (const line of stderrLines) {
        lines.push(`  ${c.red(line)}`)
      }
    }

    if (result.outputTruncated) {
      lines.push(`  ${c.red(`Output truncated after ${result.maxOutputBytes} bytes`)}`)
    }

    if (result.timedOut) {
      lines.push(`  ${c.red('Command timed out')}`)
    }

    if (result.interrupted) {
      lines.push(`  ${c.red('Command interrupted')}`)
    }

    if (result.exitCode !== 0) {
      lines.push(`  ${c.red(`Exit code: ${result.exitCode}`)}`)
    }

    return lines.join('\n')
  }

  formatCommandPrompt(command) {
    return `${c.yellow('$')} ${command}`
  }
}
