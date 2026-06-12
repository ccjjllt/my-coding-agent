// ============================================================
// Daemon �?后台守护进程
// ============================================================

import { spawn, execSync } from 'child_process'
import { readFile, writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { homedir } from 'os'
import { existsSync } from 'fs'

export class Daemon {
  constructor(options = {}) {
this.name = options.name || 'cc-agent'

    this.pidFile = options.pidFile || join(homedir(), '.cc', `${this.name}.pid`)

    this.logFile = options.logFile || join(homedir(), '.cc', `${this.name}.log`)
  }

  async start(command, args = []) {
    if (await this.isRunning()) {
      return { started: false, reason: 'Already running' }
    }

    await mkdir(join(this.pidFile, '..'), { recursive: true })

    const child = spawn(command, args, {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    await writeFile(this.pidFile, String(child.pid), 'utf-8')

    child.stdout?.pipe?.(require('fs').createWriteStream(this.logFile, { flags: 'a' }))
    child.stderr?.pipe?.(require('fs').createWriteStream(this.logFile, { flags: 'a' }))
    child.unref()

    return { started: true, pid: child.pid }
  }

  async stop() {
    const pid = await this.getPid()
    if (!pid) return { stopped: false, reason: 'Not running' }

    try {
      process.kill(pid, 'SIGTERM')
      await new Promise(r => setTimeout(r, 1000))
      try { process.kill(pid, 'SIGKILL') } catch {}
    } catch {}

    try { require('fs').unlinkSync(this.pidFile) } catch {}
    return { stopped: true }
  }

  async getPid() {
    try {
      const content = await readFile(this.pidFile, 'utf-8')
      return parseInt(content.trim()) || null
    } catch {
      return null
    }
  }

  async isRunning() {
    const pid = await this.getPid()
    if (!pid) return false
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  async status() {
    const running = await this.isRunning()
    const pid = await this.getPid()
    return { running, pid, name: this.name }
  }
}

export function createDaemon(options) {
  return new Daemon(options)
}
