import { buildTool } from '../types/index.mjs'
import { CheckpointManager } from '../memory/CheckpointManager.mjs'
import { join } from 'path'

export const CheckpointSaveTool = buildTool({
  name: 'CheckpointSave',
  description: `Save current session state as a checkpoint.
- Captures active intent, next action, task tree, current work, etc.
- Use this to preserve context before switching tasks or ending session.`,
  inputSchema: {
    type: 'object',
    properties: {
      activeIntent: { type: 'string', description: 'What you are currently doing' },
      nextAction: { type: 'string', description: 'What to do next' },
      taskTree: { type: 'string', description: 'Task decomposition and status' },
      currentWork: { type: 'string', description: 'Current work details' },
      files: { type: 'string', description: 'Related files' },
      learnings: { type: 'string', description: 'Lessons learned' },
      errors: { type: 'string', description: 'Errors encountered' },
      sessionId: { type: 'string', description: 'Session ID to save checkpoint for' },
    },
    required: ['activeIntent'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'checkpoint save state session',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.chovy', 'memory')
    const manager = new CheckpointManager(baseDir)
    
    const sessionId = input.sessionId || context.sessionId || 'current'
    
    await manager.save(sessionId, input)

    return {
      output: `Checkpoint saved for session ${sessionId}`,
      metadata: { sessionId },
    }
  },
})
