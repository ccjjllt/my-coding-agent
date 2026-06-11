// src/tools/MemoryWriteTool.mjs
import { buildTool } from '../types/index.mjs'

export const MemoryWriteTool = buildTool({
  name: 'MemoryWrite',
  description: `Write a memory entry for future sessions.
- Stores in SQLite for search and in Markdown for human readability.
- Use scope="global" for cross-project preferences (e.g., coding style).
- Use scope="project" for project-specific facts, decisions, context.`,
  inputSchema: {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        enum: ['fact', 'preference', 'decision', 'project_context', 'user'],
        description: 'Memory category',
      },
      content: {
        type: 'string',
        description: 'The memory content to store',
      },
      scope: {
        type: 'string',
        enum: ['global', 'project'],
        description: 'global = across all projects, project = current project only (default: project)',
        default: 'project',
      },
    },
    required: ['category', 'content'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'memory remember store save note',

  call: async (input, context) => {
    const { MemoryManager } = await import('../memory/MemoryManager.mjs')
    const { join } = await import('path')

    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new MemoryManager(baseDir)

    try {
      const id = await manager.write({
        category: input.category,
        content: input.content,
        scope: input.scope || 'project',
        projectPath: context.cwd,
      })

      return {
        output: `Memory saved (ID: ${id})\nCategory: ${input.category}\nScope: ${input.scope || 'project'}`,
        metadata: { memoryId: id },
      }
    } finally {
      manager.close()
    }
  },
})
