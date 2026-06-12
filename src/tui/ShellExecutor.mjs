// ============================================================
// TUI Shell 命令执行??!-prefix 命令处理
// ============================================================

import { exec, spawn } from 'child_process'
import { existsSync } from 'fs'
import { c, color } from '../utils/ansi.mjs'

/**
 * Shell 命令执行? * - 检?!-prefix
 * - 执行 shell 命令
 * - 捕获输入出（stdout + stderr? * - 支持中断
 */
export class ShellExecutor {
  constructor(cwd) {
    this.cwd = cwd
    this.currentProcess = null
  }

  /**
   * 检查是否是 shell 命令? 开头）
   */
  isShellCommand(input) {
    return input.trimStart().startsWith('!')
  }

  /**
   * 提取 shell 命令内容容
   * @param {string} input - 完整输入入
   * @returns {string} 去掉 ! 前缀的命?   */
  extractCommand(input) {
    const trimmed = input.trimStart()
    if (!trimmed.startsWith('!')) return ''
    return trimmed.slice(1).trim()
  }

  /**
   * 执行 shell 命令
   * @param {string} command - 要执行的命令
   * @returns {Promise<{ stdout: string, stderr: string, exitCode: number }>}
   */
  async execute(command) {
    return new Promise((resolve) => {
      const proc = exec(command, {
        cwd: existsSync(this.cwd) ? this.cwd : process.cwd(),
        timeout: 30000, // 30秒超?
        maxBuffer: 1024 * 1024, // 1MB 缓冲
        shell: true,
      }, (error, stdout, stderr) => {
        this.currentProcess = null
        resolve({
          stdout: stdout || '',
          stderr: stderr || '',
          exitCode: error ? (error.code || 1) : 0,
        })
      })

      this.currentProcess = proc
    })
  }

  /**
   * 中断当前执行的命?   */
  interrupt() {
    if (this.currentProcess) {
      this.currentProcess.kill('SIGTERM')
      // ?1 秒优雅退出，然后 SIGKILL
      setTimeout(() => {
        if (this.currentProcess) {
          this.currentProcess.kill('SIGKILL')
        }
      }, 1000)
      this.currentProcess = null
      return true
    }
    return false
  }

  /**
   * 格式化输入?   */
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

    if (result.exitCode !== 0) {
      lines.push(`  ${c.red(`Exit code: ${result.exitCode}`)}`)
    }

    return lines.join('\n')
  }

  /**
   * 格式化命令执行提?   */
  formatCommandPrompt(command) {
    return `${c.yellow('$')} ${command}`
  }
}
