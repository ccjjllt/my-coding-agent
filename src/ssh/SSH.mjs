import { spawn } from 'child_process'

export const MAX_SSH_OUTPUT_BYTES = 1024 * 1024
export const DEFAULT_SSH_TIMEOUT_MS = 30_000

function appendBounded(target, chunk, state) {
  if (state.truncated) return target
  const text = chunk.toString()
  const bytes = Buffer.byteLength(text, 'utf8')
  const remaining = state.maxBytes - state.bytes
  if (bytes <= remaining) {
    state.bytes += bytes
    return target + text
  }

  state.truncated = true
  if (remaining <= 0) return target

  let used = 0
  let slice = ''
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, 'utf8')
    if (used + chBytes > remaining) break
    slice += ch
    used += chBytes
  }
  state.bytes += used
  return target + slice
}

function validatePart(name, value) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new Error(`${name} must be a non-empty string without NUL bytes`)
  }
}

function validatePort(port) {
  const parsed = Number(port)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error('SSH port must be an integer between 1 and 65535')
  }
  return String(parsed)
}

function runProcess(file, args, options = {}) {
  const timeout = Number.isFinite(options.timeout) ? Math.max(1, options.timeout) : DEFAULT_SSH_TIMEOUT_MS
  const maxBytes = Number.isFinite(options.maxOutputBytes) ? Math.max(1, options.maxOutputBytes) : MAX_SSH_OUTPUT_BYTES

  return new Promise((resolve, reject) => {
    const state = { bytes: 0, maxBytes, truncated: false }
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let child
    let timer = null

    const finish = (result, error = false) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (error) reject(result)
      else resolve(result)
    }

    try {
      child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (err) {
      reject(err)
      return
    }

    const stop = () => {
      try { child.kill('SIGTERM') } catch {}
    }

    timer = setTimeout(() => {
      timedOut = true
      stop()
    }, timeout)

    child.stdout.on('data', (data) => {
      stdout = appendBounded(stdout, data, state)
      if (state.truncated) stop()
    })

    child.stderr.on('data', (data) => {
      stderr = appendBounded(stderr, data, state)
      if (state.truncated) stop()
    })

    child.on('error', (err) => finish(err, true))
    child.on('close', (code) => {
      const result = {
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        exitCode: timedOut || state.truncated ? -1 : (code ?? 0),
        timedOut,
        outputTruncated: state.truncated,
        outputBytes: state.bytes,
        maxOutputBytes: maxBytes,
      }
      if (result.exitCode === 0) finish(result)
      else finish(Object.assign(new Error(result.stderr || `Command failed with exit code ${result.exitCode}`), result), true)
    })
  })
}

export class SSHClient {
  constructor(options = {}) {
    this.host = options.host
    this.port = validatePort(options.port ?? 22)
    this.user = options.user ?? process.env.USER ?? process.env.USERNAME
    this.keyPath = options.keyPath
  }

  _baseArgs() {
    validatePart('SSH host', this.host)
    validatePart('SSH user', this.user)
    const args = [
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'ConnectTimeout=10',
      '-p', this.port,
    ]
    if (this.keyPath) {
      validatePart('SSH keyPath', this.keyPath)
      args.push('-i', this.keyPath)
    }
    return args
  }

  async exec(command, options = {}) {
    validatePart('SSH command', command)
    const args = [...this._baseArgs(), `${this.user}@${this.host}`, command]
    const { stdout, stderr, ...metadata } = await runProcess('ssh', args, options)
    return { stdout, stderr, metadata }
  }

  async upload(localPath, remotePath, options = {}) {
    validatePart('localPath', localPath)
    validatePart('remotePath', remotePath)
    const args = ['-o', 'StrictHostKeyChecking=no']
    if (this.keyPath) {
      validatePart('SSH keyPath', this.keyPath)
      args.push('-i', this.keyPath)
    }
    args.push('-P', this.port, localPath, `${this.user}@${this.host}:${remotePath}`)
    await runProcess('scp', args, options)
  }

  async download(remotePath, localPath, options = {}) {
    validatePart('remotePath', remotePath)
    validatePart('localPath', localPath)
    const args = ['-o', 'StrictHostKeyChecking=no']
    if (this.keyPath) {
      validatePart('SSH keyPath', this.keyPath)
      args.push('-i', this.keyPath)
    }
    args.push('-P', this.port, `${this.user}@${this.host}:${remotePath}`, localPath)
    await runProcess('scp', args, options)
  }

  async test() {
    try {
      await this.exec('echo ok')
      return { connected: true }
    } catch (err) {
      return { connected: false, error: err.message }
    }
  }
}

export function createSSH(options) {
  return new SSHClient(options)
}
