// ============================================================
// Shell �?跨平�?Shell 集成
//
// 功能�?// - 跨平�?shell 检测（bash, zsh, powershell, cmd�?// - 进程管理（前�?后台�?// - 交互�?stdin 支持
// - 进程�?kill
// - 环境变量注入
// ============================================================

import { spawn, spawnSync } from 'child_process'
import { platform, homedir } from 'os'
import { join } from 'path'
import { existsSync } from 'fs'
import { EventEmitter } from 'events'

export const MAX_SHELL_OUTPUT_BYTES = 1024 * 1024

/**
 * @typedef {Object} ShellConfig
 * @property {string} shell - shell 可执行文件路
   * @property {string} shellType - shell 类型 (bash, zsh, powershell, cmd, fish)
 * @property {string[]} args - 默认参数
 * @property {Object} env - 环境变量
 */

/**
 * @typedef {Object} ProcessInfo
 * @property {number} pid - 进程 ID
 * @property {string} command - 命令
 * @property {number} startTime - 启动时间
 * @property {'running'|'completed'|'killed'} status - 状�? */

export class Shell extends EventEmitter {
  constructor(options = {}) {
    super()
    this.cwd = options.cwd || process.cwd()
    this.config = null
    this.processes = new Map()
    this._shellCache = null
  }

  // ================================================================
  // Shell 检�?  // ================================================================

  /**
   * 检测可用的 shell
   */
  detectShell() {
    if (this._shellCache) return this._shellCache

    const plat = platform()

    if (plat === 'win32') {
      // Windows: 优先 PowerShell，其�?cmd
      if (this._findExecutable('pwsh')) {
        this._shellCache = {
          shell: 'pwsh',
          shellType: 'powershell',
          args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'],
          env: {},
        }
      } else if (this._findExecutable('powershell')) {
        this._shellCache = {
          shell: 'powershell',
          shellType: 'powershell',
          args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'],
          env: {},
        }
      } else {
        this._shellCache = {
          shell: 'cmd.exe',
          shellType: 'cmd',
          args: ['/d', '/s', '/c'],
          env: {},
        }
      }
    } else {
      // Unix: 优先 bash，其�?zsh，最�?sh
      const shellPath = process.env.SHELL || '/bin/sh'
      const shellName = shellPath.split('/').pop()

      if (shellName === 'zsh' || this._findExecutable('zsh')) {
        this._shellCache = {
          shell: this._findExecutable('zsh') || '/bin/zsh',
          shellType: 'zsh',
          args: ['--no-rcs', '-c'],
          env: {},
        }
      } else if (shellName === 'fish' || this._findExecutable('fish')) {
        this._shellCache = {
          shell: this._findExecutable('fish') || '/usr/bin/fish',
          shellType: 'fish',
          args: ['--command'],
          env: {},
        }
      } else {
        this._shellCache = {
          shell: this._findExecutable('bash') || '/bin/bash',
          shellType: 'bash',
          args: ['--noediting', '-c'],
          env: {},
        }
      }
    }

    return this._shellCache
  }

  _findExecutable(name) {
    if (!/^[A-Za-z0-9_.-]+$/.test(String(name || ''))) return null

    try {
      if (platform() === 'win32') {
        const result = spawnSync('where', [name], { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] })
        if (result.status !== 0) return null
        return result.stdout.trim().split('\n')[0].trim()
      } else {
        const result = spawnSync('which', [name], { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] })
        if (result.status !== 0) return null
        return result.stdout.trim()
      }
    } catch {
      return null
    }
  }

  // ================================================================
  // 进程管理
  // ================================================================

  /**
   * 执行命令（异步）
   */
  async exec(command, options = {}) {
    const shell = this.detectShell()
    const timeout = options.timeout || 30000
    const env = { ...process.env, ...shell.env, ...options.env }

    return new Promise((resolve, reject) => {
      const child = spawn(shell.shell, [...shell.args, command], {
        cwd: options.cwd || this.cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: false,
      })

      const processInfo = {
        pid: child.pid,
        command,
        startTime: Date.now(),
        status: 'running',
      }
      this.processes.set(child.pid, processInfo)

      let stdout = ''
      let stderr = ''
      let settled = false
      let outputTruncated = false

      const appendOutput = (target, data) => {
        if (outputTruncated) return target
        const next = target + data.toString()
        if (Buffer.byteLength(next, 'utf-8') <= MAX_SHELL_OUTPUT_BYTES) return next
        outputTruncated = true
        this._killTree(child.pid)
        return Buffer.from(next, 'utf-8').subarray(0, MAX_SHELL_OUTPUT_BYTES).toString('utf-8')
      }

      child.stdout.on('data', (data) => { stdout = appendOutput(stdout, data) })
      child.stderr.on('data', (data) => { stderr = appendOutput(stderr, data) })

      const killTimer = setTimeout(() => {
        if (settled) return
        settled = true
        this._killTree(child.pid)
        processInfo.status = 'killed'
        this.processes.delete(child.pid)
        resolve({
          stdout,
          stderr: stderr + `\n[Timed out after ${timeout}ms]`,
          exitCode: -1,
          timedOut: true,
          outputTruncated,
        })
      }, timeout)

      child.on('close', (code) => {
        if (settled) return
        settled = true
        clearTimeout(killTimer)
        processInfo.status = 'completed'
        this.processes.delete(child.pid)
        resolve({ stdout, stderr, exitCode: outputTruncated ? -1 : code, outputTruncated })
      })

      child.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(killTimer)
        processInfo.status = 'killed'
        this.processes.delete(child.pid)
        reject(err)
      })
    })
  }

  /**
   * 执行命令（同步）
   */
  execSync(command, options = {}) {
    const shell = this.detectShell()

    try {
      const result = spawnSync(shell.shell, [...shell.args, command], {
        cwd: options.cwd || this.cwd,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: options.timeout || 30000,
        maxBuffer: options.maxBuffer || MAX_SHELL_OUTPUT_BYTES,
        env: { ...process.env, ...shell.env, ...options.env },
      })

      if (result.error) {
        return {
          stdout: result.stdout?.trim() || '',
          stderr: result.error.message,
          exitCode: result.error.code === 'ETIMEDOUT' ? -1 : 1,
          timedOut: result.error.code === 'ETIMEDOUT',
        }
      }

      return {
        stdout: result.stdout?.trim() || '',
        stderr: result.stderr?.trim() || '',
        exitCode: result.status ?? 0,
      }
    } catch (err) {
      return {
        stdout: '',
        stderr: err.stderr?.trim() || err.message,
        exitCode: err.status || 1,
      }
    }
  }

  /**
   * 启动后台进程
   */
  spawn(command, options = {}) {
    const shell = this.detectShell()
    const env = { ...process.env, ...shell.env, ...options.env }

    const child = spawn(shell.shell, [...shell.args, command], {
      cwd: options.cwd || this.cwd,
      env,
      stdio: options.stdio || ['pipe', 'pipe', 'pipe'],
      detached: options.detached || false,
    })

    const processInfo = {
      pid: child.pid,
      command,
      startTime: Date.now(),
      status: 'running',
      child,
    }
    this.processes.set(child.pid, processInfo)

    child.on('close', () => {
      processInfo.status = 'completed'
      this.processes.delete(child.pid)
    })

    child.on('error', () => {
      processInfo.status = 'killed'
      this.processes.delete(child.pid)
    })

    return {
      pid: child.pid,
      process: child,
      kill: () => this._killTree(child.pid),
    }
  }

  /**
   * 杀死进程树
   */
  _killTree(pid) {
    try {
      const numericPid = Number(pid)
      if (!Number.isInteger(numericPid) || numericPid <= 0) return

      if (platform() === 'win32') {
        // Windows: 使用 taskkill
        spawnSync('taskkill', ['/PID', String(numericPid), '/T', '/F'], { stdio: 'pipe' })
      } else {
        // Unix: 使用 kill -TERM -> kill -KILL
        try {
          spawnSync('kill', ['-TERM', `-${numericPid}`], { stdio: 'pipe' })
        } catch {}
        try {
          spawnSync('kill', ['-TERM', String(numericPid)], { stdio: 'pipe' })
        } catch {}
        setTimeout(() => {
          try {
            spawnSync('kill', ['-KILL', `-${numericPid}`], { stdio: 'pipe' })
          } catch {}
          try {
            spawnSync('kill', ['-KILL', String(numericPid)], { stdio: 'pipe' })
          } catch {}
        }, 1000)
      }
    } catch {}
  }

  /**
   * 列出活跃进程
   */
  listProcesses() {
    const list = []
    for (const [pid, info] of this.processes) {
      if (info.status === 'running') {
        list.push({
          pid,
          command: info.command,
          uptime: Date.now() - info.startTime,
        })
      }
    }
    return list
  }

  /**
   * 杀死所有进�?   */
  killAll() {
    for (const [pid, info] of this.processes) {
      if (info.status === 'running') {
        this._killTree(pid)
        info.status = 'killed'
      }
    }
    this.processes.clear()
  }

  // ================================================================
  // 环境操作
  // ================================================================

  /**
   * 获取 shell 环境变量
   */
  async getEnv() {
    const shell = this.detectShell()

    if (shell.shellType === 'powershell') {
      const { stdout } = await this.exec('Get-ChildItem Env: | ForEach-Object { "$($_.Name)=$($_.Value)" }')
      return this._parseEnvOutput(stdout)
    } else {
      const { stdout } = await this.exec('env')
      return this._parseEnvOutput(stdout)
    }
  }

  _parseEnvOutput(output) {
    const env = {}
    for (const line of output.split('\n')) {
      const idx = line.indexOf('=')
      if (idx > 0) {
        env[line.substring(0, idx)] = line.substring(idx + 1)
      }
    }
    return env
  }

  /**
   * 设置环境变量
   */
  setEnv(key, value) {
    const shell = this.detectShell()
    if (shell.shellType === 'powershell') {
      shell.env[key] = value
    } else {
      shell.env[key] = value
    }
  }

  // ================================================================
  // 工具方法
  // ================================================================

  /**
   * 检查命令是否只�?   */
  isReadOnlyCommand(command) {
    const readOnlyPatterns = [
      /^ls/, /^cat/, /^head/, /^tail/, /^grep/, /^find/,
      /^wc/, /^echo/, /^pwd/, /^which/, /^whoami/, /^date/,
      /^env/, /^printenv/, /^git\s+status/, /^git\s+log/,
      /^git\s+diff/, /^git\s+branch/, /^git\s+show/,
      /^node\s+--version/, /^npm\s+--version/,
    ]
    return readOnlyPatterns.some(p => p.test(command.trim()))
  }

  /**
   * 检查命令是否危�?   */
  isDangerousCommand(command) {
    const dangerousPatterns = [
      /^rm\s+-rf?\s+/, /mkfs/, /^dd\s/, /chmod\s+777/,
      /curl.*\|\s*sh/, /wget.*\|\s*sh/, /^rm\s+\//,
    ]
    return dangerousPatterns.some(p => p.test(command.trim()))
  }

  /**
   * 检测命令是否需要交互式输入
   */
  isInteractiveCommand(command) {
    const interactivePatterns = [
      /sudo/, /passwd/, /ssh/, /git\s+push/, /git\s+pull/,
      /npm\s+login/, /yarn\s+login/,
    ]
    return interactivePatterns.some(p => p.test(command.trim()))
  }
}

// ============================================================
// 单例导出
// ============================================================

let _instance = null

export function getShell(options) {
  if (!_instance) {
    _instance = new Shell(options)
  }
  return _instance
}

export function resetShell() {
  if (_instance) {
    _instance.killAll()
    _instance = null
  }
}
