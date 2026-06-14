// PatternRecallTool.mjs — 让 LLM 显式检索跨会话代码模式（创新功能工具入口）。
import { buildTool } from '../types/index.mjs'
import { recallPatterns } from '../memory/PatternRecall.mjs'

export const PatternRecallTool = buildTool({
  name: 'PatternRecall',
  description: `Recall reusable code patterns captured from past sessions in this workspace.
- Patterns are verified code structures (error handling, config loaders, import organization, test scaffolds, class skeletons, API endpoints) that worked before.
- Use this BEFORE writing new code to reuse established project conventions instead of reinventing them.
- Returns the most relevant patterns ranked by relevance and reuse frequency.
- Patterns are captured automatically after successful FileWrite/FileEdit and stored in workspace memory.`,
  inputSchema: {
    type: 'object',
    properties: {
      task: {
        type: 'string',
        description: 'Description of what you are about to implement (e.g. "add error handling to the upload function", "create a new API endpoint for users")',
      },
      limit: {
        type: 'number',
        description: 'Maximum patterns to return (default: 3)',
        default: 3,
      },
    },
    required: ['task'],
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'pattern recall reuse code convention scaffold',

  call: async (input, context) => {
    const { getMemoryManager } = await import('../memory/sharedManager.mjs')
    const { join } = await import('path')

    if (process.env.CHOVY_PATTERN_RECALL === '0') {
      return { output: 'Pattern recall is disabled (CHOVY_PATTERN_RECALL=0).' }
    }

    const baseDir = join(context.cwd, '.chovy', 'memory')
    const manager = getMemoryManager(baseDir)
    const patterns = await recallPatterns(manager, input.task, context.cwd, { limit: input.limit || 3 })

    if (!patterns.length) {
      return { output: `No reusable code patterns found for "${input.task}". This may be the first time this kind of work is done in this workspace; verified patterns will be captured automatically after successful edits.` }
    }

    const formatted = patterns.map((p, i) => {
      const header = `### Pattern ${i + 1} (reused ${p.accessCount || 0}x, source: ${p.source || 'pattern'})`
      return `${header}\n${p.content}`
    }).join('\n\n')

    return {
      output: `Found ${patterns.length} reusable pattern(s) for "${input.task}":\n\n${formatted}\n\nAdapt these to match current needs rather than writing from scratch.`,
      metadata: { count: patterns.length, patterns },
    }
  },
})
