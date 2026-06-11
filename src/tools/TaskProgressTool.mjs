import { buildTool } from '../types/index.mjs'
import { TaskProgressManager } from '../memory/TaskProgressManager.mjs'
import { join } from 'path'

export const TaskProgressTool = buildTool({
  name: 'TaskProgress',
  description: `Update task progress tracking.
- Create new tasks, update status, add progress steps.
- Each task has its own progress.md file.`,
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['create', 'update_status', 'add_step', 'read'],
        description: 'Action to perform',
      },
      taskId: { type: 'string', description: 'Task ID (e.g., T1, T2)' },
      title: { type: 'string', description: 'Task title (for create)' },
      status: { type: 'string', description: 'New status (for update_status)' },
      step: { type: 'string', description: 'Progress step (for add_step)' },
    },
    required: ['action', 'taskId'],
  },

  isReadOnly: (input) => input?.action === 'read',
  category: 'task',
  searchHint: 'task progress track status',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new TaskProgressManager(baseDir)
    
    const sessionId = 'current'

    switch (input.action) {
      case 'create':
        await manager.create(sessionId, input.taskId, input.title || 'Untitled')
        return { output: `Task ${input.taskId} created` }

      case 'update_status':
        await manager.updateStatus(sessionId, input.taskId, input.status)
        return { output: `Task ${input.taskId} status updated to ${input.status}` }

      case 'add_step':
        await manager.addStep(sessionId, input.taskId, input.step)
        return { output: `Step added to task ${input.taskId}` }

      case 'read':
        const progress = await manager.read(sessionId, input.taskId)
        return {
          output: progress || `No progress found for task ${input.taskId}`,
          metadata: { taskId: input.taskId },
        }

      default:
        return { output: `Unknown action: ${input.action}`, isError: true }
    }
  },
})