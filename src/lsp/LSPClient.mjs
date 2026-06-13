import { spawn as childProcessSpawn } from 'child_process'
import { EventEmitter } from 'events'

export const LSPClientStatus = {
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  ERROR: 'error',
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_STDERR_LIMIT_BYTES = 64 * 1024

function createError(message, details = {}) {
  const error = new Error(message)
  Object.assign(error, details)
  return error
}

function appendBounded(current, chunk, limit) {
  const next = current + chunk.toString('utf-8')
  if (next.length <= limit) return next
  return next.slice(next.length - limit)
}

export class LSPClient extends EventEmitter {
  constructor(server, options = {}) {
    super()
    this.server = server
    this.name = server.name
    this.status = LSPClientStatus.DISCONNECTED
    this.process = null
    this.error = null
    this.cwd = null
    this.stderr = ''
    this._spawn = options.spawn || childProcessSpawn
    this._requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this._stderrLimitBytes = options.stderrLimitBytes ?? DEFAULT_STDERR_LIMIT_BYTES
    this._requestId = 0
    this._pendingRequests = new Map()
    this._buffer = Buffer.alloc(0)
    this._diagnostics = new Map()
    this._disconnecting = false
  }

  async connect(options = {}) {
    if (this.status === LSPClientStatus.CONNECTED) return
    if (this.status === LSPClientStatus.CONNECTING) return

    const [command, ...args] = this.server.command || []
    if (!command) {
      throw createError(`LSP server "${this.name}" has no command configured`, { code: 'LSP_COMMAND_MISSING' })
    }

    this.status = LSPClientStatus.CONNECTING
    this.error = null
    this.stderr = ''
    this.cwd = options.cwd || process.cwd()
    this._disconnecting = false

    try {
      const child = this._spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: this.cwd,
        env: { ...process.env, ...this.server.env },
        windowsHide: true,
      })
      this.process = child
      this._attachProcess(child)
      await this._initialize()
      if (this.process !== child || this.status === LSPClientStatus.ERROR) {
        throw createError(`LSP server "${this.name}" exited during initialization`, { code: 'LSP_INIT_EXIT' })
      }
      this.status = LSPClientStatus.CONNECTED
      this.emit('connected', { name: this.name })
    } catch (err) {
      this.status = LSPClientStatus.ERROR
      this.error = err.message
      this._rejectAllPending(err)
      await this._terminateProcess()
      throw err
    }
  }

  async disconnect() {
    this._disconnecting = true
    this._rejectAllPending(createError(`LSP server "${this.name}" disconnected`, { code: 'LSP_DISCONNECTED' }))
    await this._terminateProcess()
    this.status = LSPClientStatus.DISCONNECTED
    this.process = null
    this._buffer = Buffer.alloc(0)
    this._disconnecting = false
  }

  _attachProcess(child) {
    child.once('error', (err) => {
      const error = createError(`LSP server "${this.name}" failed: ${err.message}`, {
        code: err.code || 'LSP_PROCESS_ERROR',
        cause: err,
      })
      this._markProcessFailed(error)
    })

    child.once('exit', (code, signal) => {
      if (this.process === child) this.process = null
      const expected = this._disconnecting || this.status === LSPClientStatus.ERROR
      const status = expected ? LSPClientStatus.DISCONNECTED : LSPClientStatus.ERROR

      const error = createError(`LSP server "${this.name}" exited with code ${code ?? 'null'}${signal ? ` and signal ${signal}` : ''}`, {
        code: 'LSP_PROCESS_EXIT',
        exitCode: code,
        signal,
      })
      if (!expected) {
        this.status = status
        this.error = error.message
        this._rejectAllPending(error)
      }
      this.emit('disconnected', { name: this.name, code, signal, expected })
    })

    child.stdout?.on('data', (data) => {
      this._handleData(data)
    })

    child.stderr?.on('data', (data) => {
      this.stderr = appendBounded(this.stderr, data, this._stderrLimitBytes)
      this.emit('stderr', { name: this.name, data: data.toString('utf-8') })
    })
  }

  _markProcessFailed(error) {
    this.status = LSPClientStatus.ERROR
    this.error = error.message
    this._rejectAllPending(error)
    if (this.listenerCount('error') > 0) {
      this.emit('error', { name: this.name, error })
    }
    this.emit('clientError', { name: this.name, error })
  }

  async _terminateProcess() {
    const child = this.process
    if (!child) return
    this.process = null

    try { child.stdin?.end() } catch {}
    if (child.exitCode === null && !child.killed) {
      try { child.kill('SIGTERM') } catch {}
    }
  }

  _handleData(data) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf-8')
    this._buffer = Buffer.concat([this._buffer, chunk])
    if (this._drainFramedMessages() || /^Content-Length:/i.test(this._buffer.toString('utf-8', 0, Math.min(this._buffer.length, 32)))) return

    const text = this._buffer.toString('utf-8')
    const lines = text.split('\n')
    this._buffer = Buffer.from(lines.pop() || '', 'utf-8')

    for (const line of lines) {
      if (!line.trim()) continue
      try {
        this._handleMessage(JSON.parse(line))
      } catch (err) {
        this.emit('parseError', { name: this.name, line, error: err })
      }
    }
  }

  _drainFramedMessages() {
    let parsedAny = false

    while (true) {
      const headerEnd = this._buffer.indexOf('\r\n\r\n')
      if (headerEnd === -1) return parsedAny

      const header = this._buffer.toString('ascii', 0, headerEnd)
      const lengthMatch = /^Content-Length:\s*(\d+)\s*$/im.exec(header)
      if (!lengthMatch) return parsedAny

      const bodyLength = Number(lengthMatch[1])
      const bodyStart = headerEnd + 4
      const bodyEnd = bodyStart + bodyLength
      if (this._buffer.length < bodyEnd) return parsedAny

      const body = this._buffer.toString('utf-8', bodyStart, bodyEnd)
      this._buffer = this._buffer.slice(bodyEnd)
      parsedAny = true

      try {
        this._handleMessage(JSON.parse(body))
      } catch (err) {
        this.emit('parseError', { name: this.name, line: body, error: err })
      }
    }
  }

  _handleMessage(message) {
    if (message.id !== undefined && this._pendingRequests.has(message.id)) {
      const pending = this._pendingRequests.get(message.id)
      this._pendingRequests.delete(message.id)

      if (message.error) {
        pending.reject(createError(message.error.message || 'LSP request failed', {
          code: message.error.code,
          data: message.error.data,
        }))
      } else {
        pending.resolve(message.result)
      }
    }

    if (message.method === 'textDocument/publishDiagnostics') {
      this._handleDiagnostics(message.params || {})
    }
  }

  _handleDiagnostics(params) {
    const uri = params.uri
    if (!uri) return
    const diagnostics = Array.isArray(params.diagnostics) ? params.diagnostics : []
    this._diagnostics.set(uri, diagnostics)
    this.emit('diagnostics', { uri, diagnostics })
  }

  async _request(method, params = {}) {
    if (!this.process?.stdin?.writable) {
      throw createError(`LSP server "${this.name}" is not connected`, { code: 'LSP_NOT_CONNECTED' })
    }

    return new Promise((resolve, reject) => {
      const id = ++this._requestId
      const timer = setTimeout(() => {
        this._pendingRequests.delete(id)
        reject(createError(`LSP request timed out: ${method}`, { code: 'LSP_REQUEST_TIMEOUT', method }))
      }, this._requestTimeoutMs)

      this._pendingRequests.set(id, {
        resolve: (result) => {
          clearTimeout(timer)
          resolve(result)
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })

      const payload = this._encodeMessage({ jsonrpc: '2.0', id, method, params })
      this.process.stdin.write(payload, (err) => {
        if (!err) return
        const pending = this._pendingRequests.get(id)
        if (!pending) return
        this._pendingRequests.delete(id)
        pending.reject(createError(`LSP request write failed: ${err.message}`, { code: 'LSP_WRITE_FAILED', cause: err }))
      })
    })
  }

  _notify(method, params = {}) {
    if (!this.process?.stdin?.writable) return false
    this.process.stdin.write(this._encodeMessage({ jsonrpc: '2.0', method, params }))
    return true
  }

  _encodeMessage(message) {
    const body = JSON.stringify(message)
    return `Content-Length: ${Buffer.byteLength(body, 'utf-8')}\r\n\r\n${body}`
  }

  async _initialize() {
    const result = await this._request('initialize', {
      processId: process.pid,
      capabilities: {
        textDocument: {
          synchronization: { didOpen: true, didChange: true, willSave: false, didSave: true },
          completion: { completionItem: { snippetSupport: true } },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          definition: { dynamicRegistration: true },
          references: { dynamicRegistration: true },
          diagnostics: { dynamicRegistration: true },
        },
      },
      initializationOptions: this.server.initialization || {},
      rootUri: this.cwd ? `file://${this.cwd}` : null,
    })

    this._notify('initialized', {})
    return result
  }

  didOpen(filePath, content, languageId) {
    this._notify('textDocument/didOpen', {
      textDocument: { uri: `file://${filePath}`, languageId, version: 1, text: content },
    })
  }

  didClose(filePath) {
    this._notify('textDocument/didClose', { textDocument: { uri: `file://${filePath}` } })
  }

  didChange(filePath, content, version) {
    this._notify('textDocument/didChange', {
      textDocument: { uri: `file://${filePath}`, version },
      contentChanges: [{ text: content }],
    })
  }

  didSave(filePath, content) {
    this._notify('textDocument/didSave', { textDocument: { uri: `file://${filePath}` }, text: content })
  }

  getDiagnostics(filePath) {
    return this._diagnostics.get(`file://${filePath}`) || []
  }

  getAllDiagnostics() {
    return new Map(this._diagnostics)
  }

  clearDiagnostics(filePath) {
    this._diagnostics.delete(`file://${filePath}`)
  }

  getStatus() {
    return {
      name: this.name,
      status: this.status,
      error: this.error,
      diagnosticCount: this._diagnostics.size,
      pendingRequests: this._pendingRequests.size,
      stderr: this.stderr,
    }
  }

  _rejectAllPending(error) {
    for (const pending of this._pendingRequests.values()) {
      pending.reject(error)
    }
    this._pendingRequests.clear()
  }
}
