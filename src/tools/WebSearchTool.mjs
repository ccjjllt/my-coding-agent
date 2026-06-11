// ============================================================
// WebSearchTool — 网络搜索
// ============================================================

import { buildTool } from '../types/index.mjs'

export const WebSearchTool = buildTool({
  name: 'WebSearch',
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

  call: async (input, context) => {
    // 使用 DuckDuckGo HTML 搜索（无需 API key）
    try {
      const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(input.query)}`
      const resp = await fetch(url, {
        signal: AbortSignal.timeout(10000),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Bot/1.0)' },
      })
      const html = await resp.text()

      // 提取搜索结果
      const results = []
      const regex = /<a[^>]+class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi
      let match
      while ((match = regex.exec(html)) && results.length < (input.max_results || 5)) {
        const link = match[1]
        const title = match[2].replace(/<[^>]+>/g, '').trim()
        const snippet = match[3].replace(/<[^>]+>/g, '').trim()
        if (title && snippet) results.push({ title, url: link, snippet })
      }

      if (results.length === 0) {
        return { output: `No results for: ${input.query}` }
      }

      const formatted = results.map((r, i) =>
        `${i + 1}. ${r.title}\n   ${r.snippet}\n   ${r.url}`
      ).join('\n\n')

      return { output: formatted, metadata: { count: results.length } }
    } catch (err) {
      return { output: `Search failed: ${err.message}`, isError: true }
    }
  },
})
