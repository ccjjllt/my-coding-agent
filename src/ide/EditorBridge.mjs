// ============================================================
// Editor bridge helpers shared by IDE integrations
// ============================================================

export const DEFAULT_EDITOR_BRIDGE_PORT_MIN = 16384
export const DEFAULT_EDITOR_BRIDGE_PORT_MAX = 65535
export const DEFAULT_EDITOR_BRIDGE_HOST = 'localhost'

export function chooseControlPort({
  min = DEFAULT_EDITOR_BRIDGE_PORT_MIN,
  max = DEFAULT_EDITOR_BRIDGE_PORT_MAX,
  random = Math.random,
} = {}) {
  const lower = normalizePortBound(min, 'min')
  const upper = normalizePortBound(max, 'max')
  if (upper < lower) throw new Error(`Invalid port range: ${lower}-${upper}`)

  const value = Number(random())
  const ratio = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999999999) : 0
  return Math.floor(ratio * (upper - lower + 1)) + lower
}

export function formatEditorFileReference(relativePath, selection = null) {
  const path = normalizeRelativeEditorPath(relativePath)
  const range = normalizeEditorSelection(selection)
  if (!range) return `@${path}`
  return range.start === range.end
    ? `@${path}#L${range.start}`
    : `@${path}#L${range.start}-L${range.end}`
}

export async function probeTUI({ port, host = DEFAULT_EDITOR_BRIDGE_HOST, fetchImpl = globalThis.fetch } = {}) {
  const response = await requestControlServer({
    port,
    host,
    path: '/app',
    fetchImpl,
  })
  return parseJsonResponse(response)
}

export async function appendPrompt({ port, text, submit = false, host = DEFAULT_EDITOR_BRIDGE_HOST, fetchImpl = globalThis.fetch } = {}) {
  const body = { text: String(text ?? '') }
  if (submit) body.submit = true
  const response = await requestControlServer({
    port,
    host,
    path: '/tui/append-prompt',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    fetchImpl,
  })
  return parseJsonResponse(response)
}

export function buildControlServerUrl({ port, host = DEFAULT_EDITOR_BRIDGE_HOST, path = '/app' } = {}) {
  const normalizedPort = normalizePortBound(port, 'port')
  const normalizedHost = normalizeHost(host)
  const normalizedPath = String(path || '/app').startsWith('/') ? String(path || '/app') : `/${path}`
  const encodedHost = normalizedHost.includes(':') && !normalizedHost.startsWith('[')
    ? `[${normalizedHost}]`
    : normalizedHost
  return `http://${encodedHost}:${normalizedPort}${normalizedPath}`
}

async function requestControlServer({ port, host, path, method = 'GET', headers, body, fetchImpl }) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch implementation is required')
  return fetchImpl(buildControlServerUrl({ port, host, path }), { method, headers, body })
}

async function parseJsonResponse(response) {
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }

  if (!response.ok) {
    const err = new Error(data?.error || `TUI control request failed with status ${response.status}`)
    err.status = response.status
    err.response = data
    throw err
  }
  return data
}

function normalizeEditorSelection(selection) {
  if (!selection || selection.isEmpty === true) return null
  const startLine = selection.startLine ?? selection.start?.line
  const endLine = selection.endLine ?? selection.end?.line ?? startLine
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine)) return null

  const start = startLine + 1
  const end = endLine + 1
  if (start < 1 || end < start) throw new Error(`Invalid editor selection lines: ${start}-${end}`)
  return { start, end }
}

function normalizeRelativeEditorPath(path) {
  const value = String(path || '').trim().replace(/\\/g, '/')
  if (!value) throw new Error('Editor file reference path is required')
  if (value.startsWith('/') || /^[A-Za-z]:\//.test(value)) {
    throw new Error(`Editor file reference must be workspace-relative: ${value}`)
  }
  if (value.split('/').some(part => part === '..')) {
    throw new Error(`Editor file reference must stay inside the workspace: ${value}`)
  }
  return value
}

function normalizeHost(host) {
  const value = String(host || DEFAULT_EDITOR_BRIDGE_HOST).trim()
  if (!value) throw new Error('Control server host is required')
  return value
}

function normalizePortBound(port, name) {
  const value = Number(port)
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`Invalid ${name} port: ${port}`)
  }
  return value
}

