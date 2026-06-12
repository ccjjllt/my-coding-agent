import { buildTool } from '../types/index.mjs'
import { getTaskStore } from './TaskDecomposeTool.mjs'

export const TaskUpdateTool = buildTool({
  name: 'TaskUpdate',
  description: `Update the status of a task or subtask.
- Mark tasks as in_progress, done, or blocked
- When a task is done, checks if dependent tasks can be unblocked
- Returns confirmation with updated task tree`,
  inputSchema: {
    type: 'object',
    properties: {
      task_id: {
        type: 'string',
        description: 'Task ID to update (e.g., T1, T2)',
      },
      status: {
        type: 'string',
        enum: ['in_progress', 'done', 'blocked'],
        description: 'New status',
      },
      notes: {
        type: 'string',
        description: 'Optional notes about the status change',
      },
    },
    required: ['task_id', 'status'],
  },

  isReadOnly: () => false,
  category: 'task',
  searchHint: 'task update status progress',

  call: async (input, context) => {
    const store = getTaskStore()
    const task = store.get(input.task_id)

    if (!task) {
      return {
        output: `Error: Task "${input.task_id}" not found`,
        isError: true,
      }
    }

    const oldStatus = task.status
    task.status = input.status
    task.updatedAt = Date.now()
    if (input.notes) task.notes = input.notes

    const unblocked = []
    if (input.status === 'done') {
      for (const [id, t] of store) {
        if (t.status === 'blocked' && t.dependencies?.includes(input.task_id)) {
          const allDepsDone = t.dependencies.every(dep => {
            const depTask = store.get(dep)
            return depTask?.status === 'done'
          })
          if (allDepsDone) {
            t.status = 'pending'
            unblocked.push(id)
          }
        }
      }
    }

    const lines = [
      `Updated ${input.task_id}: ${oldStatus} → ${input.status}`,
    ]
    if (input.notes) lines.push(`Notes: ${input.notes}`)
    if (unblocked.length) lines.push(`Unblocked: ${unblocked.join(', ')}`)

    const allSubtasks = [...store.values()].filter(t => t.parentId)
    if (allSubtasks.length > 0) {
      const done = allSubtasks.filter(t => t.status === 'done').length
      const inProgress = allSubtasks.filter(t => t.status === 'in_progress').length
      const pending = allSubtasks.filter(t => t.status === 'pending').length
      const blocked = allSubtasks.filter(t => t.status === 'blocked').length
      lines.push('')
      lines.push(`Progress: ${done}/${allSubtasks.length} done, ${inProgress} in_progress, ${pending} pending, ${blocked} blocked`)
    }

    return {
      output: lines.join('\n'),
      metadata: { taskId: input.task_id, status: input.status, unblocked },
    }
  },
})
