// ============================================================
// Background daemon process manager
// ============================================================

import { spawn } from 'child_process'
import { createWriteStream } from 'fs'
import { readFile, mkdir, unlink, open, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { homedir } from 'os'

import { atomicWriteFile } from '../memory/atomicWrite.mjs'

function validateCommand(command) {
  if (typeof command !== 'string' || command.trim() === '' || command.includes('\0')) {
    throw new Error('Daemon command must be a non-empty string without NUL bytes')
  }
}

function validateArgs(args) {
  if (!Array.isArray(args)) throw new Error('Daemon args must be an array')
  for (const arg of args) {
    if (typeof arg !== 'string' || arg.includes('\0')) {
      throw new Error('Daemon args must be strings without NUL bytes')
    }
  }
}

function validPid(pid) {
  return Number.isInteger(pid) && pid > 0
}

async function assertAppendableFile(filePath, label) {
  let handle
  try {
    const existing = await stat(filePath).catch(err => {
      if (err?.code === 'ENOENT') return null
      throw err
    })
    if (existing?.isDirectory()) {
      throw new Error('target is a directory')
    }
    handle = await open(filePath, 'a')
  } catch (err) {
    throw new Error(`${label} is not appendable: ${err.message}`, { cause: err })
  } finally {
    if (handle) await handle.close().catch(() => {})
  }
}

function wrapDaemonFileError(operation, err, filePath) {
  const wrapped = new Error(`Failed to ${operation} daemon file ${filePath}: ${err.message}`)
  wrapped.cause = err
  wrapped.path = filePath
  if (err?.code) wrapped.code = err.code
  return wrapped
}

export class Daemon {
  constructor(options = {}) {
    this.name = options.name || 'cc-agent'
    this.pidFile = options.pidFile || join(homedir(), '.cc', `${this.name}.pid`)
    this.logFile = options.logFile || join(homedir(), '.cc', `${this.name}.log`)
    this.spawnImpl = options.spawnImpl || spawn
    this.killImpl = options.killImpl || process.kill
    this.stopGraceMs = Number.isFinite(options.stopGraceMs) ? Math.max(0, options.stopGraceMs) : 1000
  }

  async start(command, args = []) {
    validateCommand(command)
    validateArgs(args)

    if (await this.isRunning()) {
      return { started: false, reason: 'Already running' }
    }

    await mkdir(dirname(this.pidFile), { recursive: true })
    await mkdir(dirname(this.logFile), { recursive: true })
    await assertAppendableFile(this.logFile, 'Daemon log file')

    let child
    try {
      child = this.spawnImpl(command, args, {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (err) {
      throw err
    }

    if (!validPid(child.pid)) {
      throw new Error('Daemon process did not provide a valid pid')
    }

    await atomicWriteFile(this.pidFile, String(child.pid), 'utf-8')

    const log = createWriteStream(this.logFile, { flags: 'a' })
    log.on('error', () => {})
    child.stdout?.pipe?.(log, { end: false })
    child.stderr?.pipe?.(log, { end: false })
    child.on?.('close', () => log.end())
    child.on?.('error', () => log.end())
    child.unref?.()

    return { started: true, pid: child.pid }
  }

  async stop() {
    const pid = await this.getPid()
    if (!pid) return { stopped: false, reason: 'Not running' }

    try {
      this.killImpl(pid, 'SIGTERM')
      await new Promise(r => setTimeout(r, this.stopGraceMs))
      try { this.killImpl(pid, 'SIGKILL') } catch {}
    } catch {}

    try {
      await unlink(this.pidFile)
    } catch (err) {
      if (err?.code !== 'ENOENT') throw wrapDaemonFileError('remove pid', err, this.pidFile)
    }
    return { stopped: true }
  }

  async getPid() {
    try {
      const content = await readFile(this.pidFile, 'utf-8')
      const pid = Number.parseInt(content.trim(), 10)
      return validPid(pid) ? pid : null
    } catch {
      return null
    }
  }

  async isRunning() {
    const pid = await this.getPid()
    if (!pid) return false
    try {
      this.killImpl(pid, 0)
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
