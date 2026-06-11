import { buildTool } from '../types/index.mjs'

export const MemorySearchTool = buildTool({
  name: 'MemorySearch',
  description: `Search memories from past sessions.
- Find facts, preferences, decisions, and project context stored previously.
- Filter by category for more precise results.
- Returns most relevant and recently accessed entries first.`,
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Search keywords to find relevant memories',
      },
      category: {
        type: 'string',
        enum: ['fact', 'preference', 'decision', 'project_context', 'user'],
        description: 'Filter by memory category (optional)',
      },
      limit: {
        type: 'number',
        description: 'Maximum results (default: 10)',
        default: 10,
      },
    },
    required: ['query'],
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'memory search find recall retrieve',

  call: async (input, context) => {
    const { MemoryManager } = await import('../memory/MemoryManager.mjs')
    const { join } = await import('path')

    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new MemoryManager(baseDir)

    try {
      const results = await manager.search(input.query, {
        category: input.category,
        limit: input.limit || 10,
      })

      if (results.length === 0) {
        return { output: `No memories found for "${input.query}"` }
      }

      const formatted = results.map((m, i) =>
        `${i + 1}. [${m.category}] ${m.content}\n   (accessed ${m.accessCount}x, last: ${m.lastAccessed || 'never'})`
      ).join('\n\n')

      return {
        output: `Found ${results.length} memories:\n\n${formatted}`,
        metadata: { count: results.length, results },
      }
    } finally {
      manager.close()
    }
  },
})
