// ============================================================
// TaskTool — 任务管理工具（Shell 风格的任务操作接口）
// ============================================================

import { buildTool } from '../types/index.mjs'
import { TaskRegistry } from '../task/TaskRegistry.mjs'
import { join } from 'path'

export const TaskTool = buildTool({
  name: 'Task',
  description: `Manage tasks with tree structure (T1, T1.1, T1.2...).
- Create, list, get, start, block, unblock, done, abandon, rename tasks
- Tasks persist across sessions via SQLite
- Automatically integrates with checkpoint system`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['create', 'list', 'get', 'start', 'block', 'unblock', 'done', 'abandon', 'rename'],
            description: 'Action to perform',
          },
          id: { type: 'string', description: 'Task ID (e.g., T1, T1.1)' },
          summary: { type: 'string', description: 'Task summary' },
          parent_id: { type: 'string', description: 'Parent task ID' },
          session_id: { type: 'string', description: 'Session ID' },
          status: { type: 'string', enum: ['open', 'in_progress', 'blocked', 'done', 'abandoned'] },
          event_summary: { type: 'string', description: 'Event note' },
          include_terminal: { type: 'boolean', description: 'Include done/abandoned in list' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['list', 'get'].includes(input?.operation?.action),
  category: 'task',
  searchHint: 'task create list start done block',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory', 'tasks')
    const registry = new TaskRegistry(baseDir)
    const op = input.operation
    const sessionId = op.session_id || 'current'

    try {
      switch (op.action) {
        case 'create': {
          const task = registry.create({
            sessionId,
            summary: op.summary,
            parentId: op.parent_id,
          })
          return {
            output: `Created ${task.id} (${task.status}): ${task.summary}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'list': {
          const tasks = registry.list({
            sessionId,
            status: op.status,
          })
          const filtered = op.include_terminal ? tasks : tasks
          const lines = filtered.map(t => `${t.id} ${t.status} — ${t.summary}`)
          return {
            output: lines.length ? lines.join('\n') : 'No tasks',
            metadata: { count: filtered.length, ids: filtered.map(t => t.id) },
          }
        }

        case 'get': {
          const task = registry.get({ sessionId, id: op.id })
          if (!task) return { output: `Task ${op.id} not found`, isError: true }
          return {
            output: JSON.stringify(task, null, 2),
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'start': {
          const task = registry.start({
            sessionId,
            id: op.id,
            owner: op.event_summary,
          })
          return {
            output: `start → ${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'block': {
          const task = registry.block({
            sessionId,
            id: op.id,
            detail: op.event_summary,
          })
          return {
            output: `block → ${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'unblock': {
          const task = registry.unblock({
            sessionId,
            id: op.id,
          })
          return {
            output: `unblock → ${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'done': {
          const task = registry.done({
            sessionId,
            id: op.id,
            eventSummary: op.event_summary,
          })
          return {
            output: `done → ${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'abandon': {
          const task = registry.abandon({
            sessionId,
            id: op.id,
            eventSummary: op.event_summary,
          })
          return {
            output: `abandon → ${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'rename': {
          const task = registry.rename({
            sessionId,
            id: op.id,
            summary: op.summary,
          })
          return {
            output: `rename → "${task.summary}"`,
            metadata: { id: task.id, status: task.status },
          }
        }

        default:
          return { output: `Unknown action: ${op.action}`, isError: true }
      }
    } finally {
      registry.close()
    }
  },
})
