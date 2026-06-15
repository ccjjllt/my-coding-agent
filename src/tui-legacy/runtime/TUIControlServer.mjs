// ============================================================
// Local-only TUI control server for editor integrations
// ============================================================

import { createServer } from 'http'

export const DEFAULT_TUI_CONTROL_HOST = '127.0.0.1'
export const MAX_APPEND_PROMPT_BYTES = 32 * 1024

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

export class TUIControlServer {
  constructor({ port, host = DEFAULT_TUI_CONTROL_HOST, onAppendPrompt, appInfo = {}, maxBodyBytes = MAX_APPEND_PROMPT_BYTES } = {}) {
    this.port = normalizePort(port)
    this.host = normalizeLocalHost(host)
    this.onAppendPrompt = onAppendPrompt
    this.appInfo = appInfo
    this.maxBodyBytes = maxBodyBytes
    this.server = null
    this.url = null
  }

  async start() {
    if (this.server) return this
    this.server = createServer((req, res) => { void this._handle(req, res) })
    await new Promise((resolve, reject) => {
      const onError = (err) => {
        this.server?.off('listening', onListening)
        reject(err)
      }
      const onListening = () => {
        this.server?.off('error', onError)
        resolve()
      }
      this.server.once('error', onError)
      this.server.once('listening', onListening)
      this.server.listen(this.port, this.host)
    })
    const address = this.server.address()
    this.port = typeof address === 'object' && address ? address.port : this.port
    this.url = `http://${this.host.includes(':') ? `[${this.host}]` : this.host}:${this.port}`
    return this
  }

  async close() {
    if (!this.server) return
    const server = this.server
    this.server = null
    await new Promise((resolve, reject) => {
      server.close(err => err ? reject(err) : resolve())
    })
  }

  async _handle(req, res) {
    try {
      if (req.method === 'GET' && req.url === '/app') {
        this._json(res, 200, {
          ok: true,
          app: 'chovy-code-tui',
          ...this.appInfo,
          port: this.port,
        })
        return
      }

      if (req.method === 'POST' && req.url === '/tui/append-prompt') {
        const body = await readBoundedJson(req, this.maxBodyBytes)
        const text = String(body?.text || '')
        if (!text.trim()) {
          this._json(res, 400, { ok: false, error: 'text is required' })
          return
        }
        const result = await this.onAppendPrompt?.(text, { submit: body?.submit === true })
        this._json(res, 200, { ok: true, appended: text.length, text: result?.text || '' })
        return
      }

      this._json(res, 404, { ok: false, error: 'not found' })
    } catch (err) {
      const status = err?.code === 'BODY_TOO_LARGE' ? 413 : 400
      this._json(res, status, { ok: false, error: err.message || 'bad request' })
    }
  }

  _json(res, status, payload) {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
    })
    res.end(body)
  }
}

export function normalizeLocalHost(host = DEFAULT_TUI_CONTROL_HOST) {
  const value = String(host || DEFAULT_TUI_CONTROL_HOST).trim()
  if (!LOCAL_HOSTS.has(value)) {
    throw new Error(`TUI control server must bind to localhost, got: ${value}`)
  }
  return value
}

function normalizePort(port) {
  const value = Number(port)
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`Invalid TUI control server port: ${port}`)
  }
  return value
}

async function readBoundedJson(req, maxBytes) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) {
      const err = new Error(`Request body exceeds ${maxBytes} bytes`)
      err.code = 'BODY_TOO_LARGE'
      throw err
    }
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf-8')
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

