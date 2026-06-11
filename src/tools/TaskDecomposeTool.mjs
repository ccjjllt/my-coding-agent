import { buildTool } from '../types/index.mjs'

// In-memory task store (shared across tool instances)
const taskStore = new Map()
let taskCounter = 0

export function getTaskStore() { return taskStore }
export function resetTaskStore() { taskStore.clear(); taskCounter = 0 }

export const TaskDecomposeTool = buildTool({
  name: 'TaskDecompose',
  description: `Break a complex task into subtasks with dependencies and tracking.
- Creates a parent task and child subtasks
- Each subtask can depend on other subtasks
- Returns a task tree with status
- Use TaskUpdate to mark subtasks as in_progress, done, or blocked`,
  inputSchema: {
    type: 'object',
    properties: {
      task: {
        type: 'string',
        description: 'High-level task description',
      },
      subtasks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Unique subtask ID (e.g., T1, T2)' },
            description: { type: 'string', description: 'What this subtask does' },
            dependencies: {
              type: 'array',
              items: { type: 'string' },
              description: 'IDs of subtasks that must complete first',
              default: [],
            },
          },
          required: ['id', 'description'],
        },
        description: 'List of subtasks',
      },
    },
    required: ['task', 'subtasks'],
  },

  isReadOnly: () => false,
  category: 'task',
  searchHint: 'task decompose break plan subtask',

  call: async (input, context) => {
    const parentId = `task-${++taskCounter}`

    // Create parent task
    const parent = {
      id: parentId,
      description: input.task,
      status: 'in_progress',
      subtasks: [],
      createdAt: Date.now(),
    }
    taskStore.set(parentId, parent)

    // Create subtasks
    for (const st of input.subtasks) {
      const subtask = {
        id: st.id,
        parentId,
        description: st.description,
        status: 'pending',
        dependencies: st.dependencies || [],
        createdAt: Date.now(),
      }
      taskStore.set(st.id, subtask)
      parent.subtasks.push(st.id)
    }

    // Build output tree
    const lines = [`Task tree for: "${input.task}"`, '']
    for (const st of input.subtasks) {
      const deps = st.dependencies?.length ? ` ← depends on ${st.dependencies.join(', ')}` : ''
      lines.push(`${st.id}: ${st.description} (pending)${deps}`)
    }
    lines.push('')
    lines.push(`Progress: 0/${input.subtasks.length} done, ${input.subtasks.length} pending`)

    return {
      output: lines.join('\n'),
      metadata: { parentId, subtaskCount: input.subtasks.length },
    }
  },
})
