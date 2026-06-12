// ============================================================
// MemoryRecallTool - selectively recall project memory files
// for the current query. Wraps recallMemories().
// ============================================================

import { join } from 'path'
import { buildTool } from '../types/index.mjs'
import { recallMemories } from '../memory/MemoryRecall.mjs'
import { createLLMClient } from '../services/llmClient.mjs'
import { findConfiguredProvider } from '../services/providers.mjs'

export const MemoryRecallTool = buildTool({
  name: 'MemoryRecall',
  description: 'Selectively recall the most relevant project memory files for a query. Returns at most N matched files with freshness annotations.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query (usually the latest user turn).' },
      limit: { type: 'number', description: 'Max files (default 5).' },
      useLLM: { type: 'boolean', description: 'Use LLM selector (default true if a provider is configured).' },
    },
    required: ['query'],
  },
  isReadOnly: () => true,
  category: 'info',
  searchHint: 'memory recall search relevant knowledge cross-session',

  call: async (input, context) => {
    const memoryDir = join(context.cwd, '.claude', 'memory')
    const limit = input.limit || 5
    const useLLM = input.useLLM !== false && !!findConfiguredProvider()

    const llmClient = useLLM ? (() => { try { return createLLMClient() } catch { return null } })() : null
    const matches = await recallMemories(input.query, memoryDir, { llmClient, limit })
    if (!matches.length) return { output: '(no relevant memories found)' }

    const blocks = matches.map(m => {
      const path = m.header.filename
      return `--- ${path} ---\n${m.content.trim()}`
    })
    return {
      output: blocks.join('\n\n'),
      metadata: { count: matches.length, paths: matches.map(m => m.header.filename) },
    }
  },
})