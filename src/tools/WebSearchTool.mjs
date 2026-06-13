// ============================================================
// WebSearchTool - 网络搜索
// ============================================================

import { buildTool } from '../types/index.mjs'
import {
  abortedWebResult,
  fetchPublicHttpUrl,
  htmlToText,
  readResponseText,
  validatePublicHttpUrl,
} from './WebFetchTool.mjs'
import { lookup as dnsLookup } from 'dns/promises'

export const WEB_SEARCH_TOOL_NAME = 'WebSearch'
export const WEB_SEARCH_TIMEOUT_MS = 10_000
export const MAX_WEB_SEARCH_RESULTS = 10
export const DEFAULT_WEB_SEARCH_RESULTS = 5
export const MAX_WEB_SEARCH_HTML_BYTES = 512 * 1024
export const MAX_WEB_SEARCH_QUERY_CHARS = 500
export const DUCKDUCKGO_HTML_URL = 'https://html.duckduckgo.com/html/'

export const WebSearchTool = buildTool({
  name: WEB_SEARCH_TOOL_NAME,
  description: 'Search the web for information. Returns result snippets with URLs.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query' },
      max_results: { type: 'number', description: 'Max results (default 5)', default: 5 },
    },
    required: ['query'],
  },
  category: 'info',
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  searchHint: 'search web internet',

  call: async (input, context = {}) => {
    try {
      if (context.signal?.aborted) return abortedWebResult(WEB_SEARCH_TOOL_NAME, context.signal.reason)

      const query = normalizeQuery(input.query)
      if (!query.ok) return { output: `Search failed: ${query.reason}`, isError: true, metadata: { rejected: true } }
      const maxResults = normalizeMaxResults(input.max_results)
      const url = new URL(DUCKDUCKGO_HTML_URL)
      url.searchParams.set('q', query.value)

      const fetchImpl = context.fetch || globalThis.fetch
      if (typeof fetchImpl !== 'function') {
        return { output: 'Search failed: fetch is not available in this runtime', isError: true }
      }

      const timeoutSignal = AbortSignal.timeout(WEB_SEARCH_TIMEOUT_MS)
      const signal = context.signal ? AbortSignal.any([context.signal, timeoutSignal]) : timeoutSignal
      const resp = await fetchPublicHttpUrl(url, {
        fetchImpl,
        signal,
        headers: { 'User-Agent': 'Chovy Code/1.0' },
        lookup: context.dnsLookup || dnsLookup,
      })
      if (!resp.ok) return { output: `Search failed: HTTP ${resp.status}: ${resp.statusText}`, isError: true, metadata: { status: resp.status } }

      const read = await readResponseText(resp, MAX_WEB_SEARCH_HTML_BYTES, signal)
      const results = parseDuckDuckGoResults(read.text, maxResults)

      if (results.length === 0) {
        return {
          output: `No results for: ${query.value}`,
          metadata: { count: 0, maxResults, bytesRead: read.bytesRead, responseTruncated: read.truncated },
        }
      }

      const formatted = results.map((r, i) =>
        `${i + 1}. ${r.title}\n   ${r.snippet}\n   ${r.url}`
      ).join('\n\n')

      return {
        output: formatted,
        metadata: { count: results.length, maxResults, bytesRead: read.bytesRead, responseTruncated: read.truncated },
      }
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR' || err.name === 'TimeoutError') return abortedWebResult(WEB_SEARCH_TOOL_NAME, err)
      return { output: `Search failed: ${err.message}`, isError: true }
    }
  },
})

function normalizeQuery(value) {
  const query = String(value ?? '').trim()
  if (!query) return { ok: false, reason: 'query is required' }
  if (query.length > MAX_WEB_SEARCH_QUERY_CHARS) {
    return { ok: false, reason: `query is too long; limit ${MAX_WEB_SEARCH_QUERY_CHARS} characters` }
  }
  return { ok: true, value: query }
}

function normalizeMaxResults(value) {
  const n = Number(value ?? DEFAULT_WEB_SEARCH_RESULTS)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_WEB_SEARCH_RESULTS
  return Math.min(Math.floor(n), MAX_WEB_SEARCH_RESULTS)
}

export function parseDuckDuckGoResults(html, maxResults = DEFAULT_WEB_SEARCH_RESULTS) {
  const results = []
  const regex = /<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi
  let match
  while ((match = regex.exec(html)) && results.length < maxResults) {
    const url = normalizeResultUrl(match[1])
    const title = htmlToText(match[2])
    const snippet = htmlToText(match[3])
    if (title && snippet && url) results.push({ title, url, snippet })
  }
  return results
}

function normalizeResultUrl(rawUrl) {
  const decoded = decodeHtmlEntities(rawUrl)
  let candidate = decoded
  try {
    const url = new URL(decoded, DUCKDUCKGO_HTML_URL)
    const uddg = url.searchParams.get('uddg')
    if (uddg) candidate = uddg
  } catch {
    return null
  }
  const validation = validatePublicHttpUrl(candidate)
  return validation.ok ? validation.url.href : null
}

function decodeHtmlEntities(text) {
  return String(text)
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
}
