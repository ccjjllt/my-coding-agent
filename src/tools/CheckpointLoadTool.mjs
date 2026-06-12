import { buildTool } from '../types/index.mjs'
import { CheckpointManager } from '../memory/CheckpointManager.mjs'
import { join } from 'path'

export const CheckpointLoadTool = buildTool({
  name: 'CheckpointLoad',
  description: `Load a session checkpoint to restore context.
- Returns the checkpoint content as markdown.
- Use this to resume work from a previous session.`,
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: { type: 'string', description: 'Session ID to load checkpoint from' },
    },
    required: ['sessionId'],
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'checkpoint load restore session',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new CheckpointManager(baseDir)
    
    const content = await manager.load(input.sessionId)
    
    if (!content) {
      return {
        output: `No checkpoint found for session ${input.sessionId}`,
        isError: true,
      }
    }

    return {
      output: content,
      metadata: { sessionId: input.sessionId },
    }
  },
})
