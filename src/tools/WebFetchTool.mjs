// ============================================================
// WebFetchTool - 获取网页内容
// ============================================================

import { buildTool } from '../types/index.mjs'
import { lookup as dnsLookup } from 'dns/promises'

export const WEB_FETCH_TOOL_NAME = 'WebFetch'
export const WEB_FETCH_TIMEOUT_MS = 15_000
export const MAX_WEB_FETCH_BYTES = 512 * 1024
export const MAX_WEB_FETCH_OUTPUT_CHARS = 10_000
export const MAX_WEB_REDIRECTS = 5

export const WebFetchTool = buildTool({
  name: WEB_FETCH_TOOL_NAME,
  description: 'Fetch a URL and return its content as text. Supports HTML to text conversion.',
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL to fetch' },
      prompt: { type: 'string', description: 'Question about the content (optional)' },
    },
    required: ['url'],
  },
  category: 'info',
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  searchHint: 'fetch url web page content',

  call: async (input, context = {}) => {
    try {
      if (context.signal?.aborted) return abortedWebResult(WEB_FETCH_TOOL_NAME, context.signal.reason)

      const validation = validatePublicHttpUrl(input.url)
      if (!validation.ok) {
        return { output: `Invalid URL: ${validation.reason}`, isError: true, metadata: { url: input.url, rejected: true } }
      }

      const fetchImpl = context.fetch || globalThis.fetch
      if (typeof fetchImpl !== 'function') {
        return { output: 'Failed to fetch: fetch is not available in this runtime', isError: true }
      }

      const timeoutSignal = AbortSignal.timeout(WEB_FETCH_TIMEOUT_MS)
      const signal = context.signal ? AbortSignal.any([context.signal, timeoutSignal]) : timeoutSignal
      const resp = await fetchPublicHttpUrl(validation.url, {
        fetchImpl,
        signal,
        headers: { 'User-Agent': 'Chovy Code/1.0' },
        lookup: context.dnsLookup || dnsLookup,
      })
      if (!resp.ok) return { output: `HTTP ${resp.status}: ${resp.statusText}`, isError: true, metadata: { url: validation.url.href, status: resp.status } }

      const contentType = resp.headers?.get?.('content-type') || ''
      const read = await readResponseText(resp, MAX_WEB_FETCH_BYTES, signal)
      let content = contentType.includes('html') ? htmlToText(read.text) : read.text

      const outputTruncated = content.length > MAX_WEB_FETCH_OUTPUT_CHARS
      if (outputTruncated) content = `${content.slice(0, MAX_WEB_FETCH_OUTPUT_CHARS)}\n... (truncated)`

      return {
        output: content,
        metadata: {
          url: validation.url.href,
          contentType,
          length: content.length,
          bytesRead: read.bytesRead,
          responseTruncated: read.truncated,
          outputTruncated,
          maxBytes: MAX_WEB_FETCH_BYTES,
        },
      }
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR' || err.name === 'TimeoutError') return abortedWebResult(WEB_FETCH_TOOL_NAME, err)
      return { output: `Failed to fetch: ${err.message}`, isError: true }
    }
  },
})

export function validatePublicHttpUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return { ok: false, reason: 'must be an absolute HTTP(S) URL' }
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    return { ok: false, reason: 'only http and https URLs are allowed' }
  }
  if (isBlockedHostname(url.hostname)) {
    return { ok: false, reason: 'local and private network hosts are not allowed' }
  }
  url.username = ''
  url.password = ''
  return { ok: true, url }
}

export async function fetchPublicHttpUrl(initialUrl, { fetchImpl, signal, headers = {}, lookup = dnsLookup, maxRedirects = MAX_WEB_REDIRECTS } = {}) {
  let currentUrl = initialUrl instanceof URL ? initialUrl : new URL(initialUrl)
  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
    const validation = validatePublicHttpUrl(currentUrl.href)
    if (!validation.ok) throw new Error(`unsafe URL: ${validation.reason}`)
    currentUrl = validation.url
    await assertPublicDns(currentUrl.hostname, lookup)

    const resp = await fetchImpl(currentUrl.href, {
      signal,
      headers,
      redirect: 'manual',
    })

    if (!isRedirectStatus(resp.status)) return resp
    const location = resp.headers?.get?.('location')
    if (!location) return resp
    currentUrl = new URL(location, currentUrl)
  }
  throw new Error(`too many redirects; limit ${maxRedirects}`)
}

async function assertPublicDns(hostname, lookup) {
  if (isIpLiteral(hostname)) return
  const records = await lookup(hostname, { all: true, verbatim: true })
  if (!records || records.length === 0) throw new Error(`DNS lookup returned no records for ${hostname}`)
  const blocked = records.find(record => isBlockedHostname(record.address))
  if (blocked) throw new Error(`DNS lookup for ${hostname} resolved to a private address`)
}

function isRedirectStatus(status) {
  return [301, 302, 303, 307, 308].includes(status)
}

function isIpLiteral(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')
}

export function isBlockedHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const isIpv6 = host.includes(':')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '0.0.0.0' || host === '::' || host === '::1') return true
  if (/^127\./.test(host)) return true
  if (/^10\./.test(host)) return true
  if (/^192\.168\./.test(host)) return true
  if (/^169\.254\./.test(host)) return true
  const private172 = host.match(/^172\.(\d+)\./)
  if (private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31) return true
  if (isIpv6 && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:'))) return true
  return false
}

export async function readResponseText(resp, maxBytes, signal) {
  if (!resp.body?.getReader) {
    const text = await resp.text()
    const buffer = Buffer.from(text, 'utf-8')
    return {
      text: buffer.subarray(0, maxBytes).toString('utf-8'),
      bytesRead: Math.min(buffer.length, maxBytes),
      truncated: buffer.length > maxBytes,
    }
  }

  const reader = resp.body.getReader()
  const chunks = []
  let bytesRead = 0
  let truncated = false
  try {
    while (true) {
      if (signal?.aborted) throw signal.reason || new DOMException('operation aborted', 'AbortError')
      const { done, value } = await reader.read()
      if (done) break
      const chunk = Buffer.from(value)
      const remaining = maxBytes - bytesRead
      if (chunk.length > remaining) {
        chunks.push(chunk.subarray(0, Math.max(remaining, 0)))
        bytesRead = maxBytes
        truncated = true
        await reader.cancel().catch(() => {})
        break
      }
      chunks.push(chunk)
      bytesRead += chunk.length
    }
  } finally {
    reader.releaseLock?.()
  }
  return { text: Buffer.concat(chunks).toString('utf-8'), bytesRead, truncated }
}

export function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export function abortedWebResult(toolName, reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `${toolName} aborted: ${detail}`,
    isError: true,
    metadata: { aborted: true },
  }
}
