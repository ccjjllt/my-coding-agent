// ============================================================
// WebFetchTool — 获取网页内容
// ============================================================

import { buildTool } from '../types/index.mjs'

export const WebFetchTool = buildTool({
  name: 'WebFetch',
  description: 'Fetch a URL and return its content as text. Supports HTML→Markdown conversion.',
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

  call: async (input, context) => {
    try {
      const resp = await fetch(input.url, {
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': 'MyCodingAgent/1.0' },
      })
      if (!resp.ok) return { output: `HTTP ${resp.status}: ${resp.statusText}`, isError: true }

      const contentType = resp.headers.get('content-type') || ''
      const text = await resp.text()

      // 简单 HTML→text 转换
      let content = text
      if (contentType.includes('html')) {
        content = text
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      }

      const maxLen = 10000
      const truncated = content.length > maxLen ? content.slice(0, maxLen) + '\n... (truncated)' : content

      return {
        output: truncated,
        metadata: { url: input.url, contentType, length: content.length },
      }
    } catch (err) {
      return { output: `Failed to fetch: ${err.message}`, isError: true }
    }
  },
})
