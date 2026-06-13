// src/tools/DreamTool.mjs
import { buildTool } from '../types/index.mjs'
import { DreamManager } from '../dream/DreamManager.mjs'

const defaultDreamManager = new DreamManager()

export const DreamTool = buildTool({
  name: 'Dream',
  description: `Scan recent session trajectories and extract durable knowledge to project memory.
- Reviews last 7 days of sessions
- Extracts rules, decisions, patterns, gotchas
- Cleans stale entries
- Use /dream to trigger manually`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['run', 'status'],
            description: 'Action to perform',
          },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'dream memory extract knowledge consolidate',

  call: async (input, context) => {
    const op = input.operation
    const manager = context?.dreamManager || defaultDreamManager

    try {
      switch (op.action) {
        case 'run': {
          const result = await manager.run(context.cwd)
          return {
            output: result.success 
              ? `Dream completed: ${result.summary || 'Done'}`
              : `Dream failed: ${result.error}`,
            isError: result.success ? undefined : true,
            metadata: { success: result.success },
          }
        }

        case 'status': {
          const status = manager.getStatus()
          return {
            output: `Dream status: ${status.running ? 'running' : 'idle'}`,
            metadata: status,
          }
        }

        default:
          return { output: `Unknown action: ${op.action}`, isError: true }
      }
    } finally {
      manager.close()
    }
  },
})
