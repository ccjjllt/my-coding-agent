import { buildTool } from '../types/index.mjs'
import { DistillManager } from '../distill/DistillManager.mjs'

const defaultDistillManager = new DistillManager()

export const DistillTool = buildTool({
  name: 'Distill',
  description: `Discover repeated manual workflows and package them into reusable assets.
- Reviews last 30 days of sessions
- Identifies repeated patterns
- Creates skills, subagents, or commands
- Use /distill to trigger manually`,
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
  searchHint: 'distill workflow package skill subagent',

  call: async (input, context) => {
    const op = input.operation
    const manager = context?.distillManager || defaultDistillManager

    try {
      switch (op.action) {
        case 'run': {
          const result = await manager.run(context.cwd)
          return {
            output: result.success
              ? `Distill completed: ${result.summary || 'Done'}`
              : `Distill failed: ${result.error}`,
            isError: result.success ? undefined : true,
            metadata: { success: result.success },
          }
        }

        case 'status': {
          const status = manager.getStatus()
          return {
            output: `Distill status: ${status.running ? 'running' : 'idle'}`,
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
