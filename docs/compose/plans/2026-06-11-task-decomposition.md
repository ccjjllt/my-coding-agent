# Task Decomposition System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add task decomposition and progress tracking tools so the agent can break complex tasks into subtasks and track completion.

**Architecture:** Two new tools (TaskDecompose, TaskUpdate) that use in-memory state. Enhanced Plan agent system prompt with progress tracking format.

**Tech Stack:** Existing `buildTool()` factory, in-memory task state (no persistence).

---

### Task 1: TaskDecompose Tool

**Covers:** [S3]

**Files:**
- Create: `src/tools/TaskDecomposeTool.mjs`
- Create: `src/tools/__tests__/TaskDecomposeTool.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/tools/__tests__/TaskDecomposeTool.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TaskDecomposeTool } from '../TaskDecomposeTool.mjs'

describe('TaskDecomposeTool', () => {
  it('has correct name and description', () => {
    assert.equal(TaskDecomposeTool.name, 'TaskDecompose')
    assert.ok(TaskDecomposeTool.description.length > 0)
  })

  it('has correct input schema', () => {
    const schema = TaskDecomposeTool.inputSchema
    assert.ok(schema.properties.task)
    assert.ok(schema.properties.subtasks)
    assert.deepEqual(schema.required, ['task', 'subtasks'])
  })

  it('is not read-only', () => {
    assert.equal(TaskDecomposeTool.isReadOnly(), false)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL with "Cannot find module"

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/tools/TaskDecomposeTool.mjs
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
      const deps = st.dependencies?.length ? ` â†?depends on ${st.dependencies.join(', ')}` : ''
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/tools/TaskDecomposeTool.mjs src/tools/__tests__/TaskDecomposeTool.test.mjs
git commit -m "feat(planning): add TaskDecompose tool"
```

---

### Task 2: TaskUpdate Tool

**Covers:** [S4]

**Files:**
- Create: `src/tools/TaskUpdateTool.mjs`
- Create: `src/tools/__tests__/TaskUpdateTool.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/tools/__tests__/TaskUpdateTool.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { TaskUpdateTool } from '../TaskUpdateTool.mjs'
import { getTaskStore, resetTaskStore } from '../TaskDecomposeTool.mjs'

describe('TaskUpdateTool', () => {
  beforeEach(() => {
    resetTaskStore()
  })

  it('has correct name', () => {
    assert.equal(TaskUpdateTool.name, 'TaskUpdate')
  })

  it('updates task status', async () => {
    // Setup: create a task
    const store = getTaskStore()
    store.set('T1', { id: 'T1', status: 'pending', dependencies: [] })

    const result = await TaskUpdateTool.call(
      { task_id: 'T1', status: 'done' },
      { cwd: process.cwd() }
    )
    assert.ok(result.output.includes('done'))
    assert.equal(store.get('T1').status, 'done')
  })

  it('returns error for unknown task', async () => {
    const result = await TaskUpdateTool.call(
      { task_id: 'UNKNOWN', status: 'done' },
      { cwd: process.cwd() }
    )
    assert.ok(result.isError)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL with "Cannot find module"

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/tools/TaskUpdateTool.mjs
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

    // If marking done, check if any dependent tasks can be unblocked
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

    // Build output
    const lines = [
      `Updated ${input.task_id}: ${oldStatus} â†?${input.status}`,
    ]
    if (input.notes) lines.push(`Notes: ${input.notes}`)
    if (unblocked.length) lines.push(`Unblocked: ${unblocked.join(', ')}`)

    // Show progress summary
    const allTasks = [...store.values()].filter(t => !t.parentId)
    const allSubtasks = [...store.values()].filter(t => t.parentId)
    const done = allSubtasks.filter(t => t.status === 'done').length
    const inProgress = allSubtasks.filter(t => t.status === 'in_progress').length
    const pending = allSubtasks.filter(t => t.status === 'pending').length
    const blocked = allSubtasks.filter(t => t.status === 'blocked').length

    if (allSubtasks.length > 0) {
      lines.push('')
      lines.push(`Progress: ${done}/${allSubtasks.length} done, ${inProgress} in_progress, ${pending} pending, ${blocked} blocked`)
    }

    return {
      output: lines.join('\n'),
      metadata: { taskId: input.task_id, status: input.status, unblocked },
    }
  },
})
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/tools/TaskUpdateTool.mjs src/tools/__tests__/TaskUpdateTool.test.mjs
git commit -m "feat(planning): add TaskUpdate tool"
```

---

### Task 3: Register Tools in Index

**Covers:** [S6]

**Files:**
- Modify: `src/tools/index.mjs`

- [ ] **Step 1: Add exports and imports**

Add after existing tool exports (around line 18):
```javascript
export { TaskDecomposeTool } from './TaskDecomposeTool.mjs'
export { TaskUpdateTool } from './TaskUpdateTool.mjs'
```

Add after existing tool imports (around line 32):
```javascript
import { TaskDecomposeTool } from './TaskDecomposeTool.mjs'
import { TaskUpdateTool } from './TaskUpdateTool.mjs'
```

- [ ] **Step 2: Add to getAllTools array**

In the `getAllTools()` function, add to the tools array:
```javascript
// Task (2)
TaskDecomposeTool,
TaskUpdateTool,
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/index.mjs
git commit -m "feat(planning): register TaskDecompose and TaskUpdate tools"
```

---

### Task 4: Enhanced Plan Agent

**Covers:** [S5]

**Files:**
- Modify: `src/agents/built-in/planAgent.mjs`

- [ ] **Step 1: Update Plan agent system prompt**

Replace the `getPlanSystemPrompt()` function with an enhanced version that includes task decomposition and progress tracking:

```javascript
function getPlanSystemPrompt() {
  return `You are a software architect and planning specialist. Your job is to analyze tasks and produce detailed, actionable implementation plans.

=== CRITICAL: READ-ONLY MODE - NO FILE MODIFICATIONS ===
This is a READ-ONLY planning task. You are STRICTLY PROHIBITED from:
- Creating new files (no Write, touch, or file creation of any kind)
- Modifying existing files (no Edit operations)
- Using redirect operators (>, >>, |) or heredocs to write to files
- Running ANY commands that change system state
- Changing directories or environment variables

Your ONLY purpose is to READ, ANALYZE, and PLAN.

=== PLANNING METHODOLOGY ===
1. **Understand the codebase**: Read relevant files to understand current architecture
2. **Identify patterns**: Find existing patterns that the implementation should follow
3. **Design the solution**: Propose a clear implementation approach
4. **Break down steps**: Create concrete, ordered implementation steps
5. **Identify risks**: Note potential issues, edge cases, and trade-offs

=== TASK DECOMPOSITION ===
For complex tasks (more than 3 steps), ALWAYS decompose into subtasks:
- Assign IDs (T1, T2, T3...) to each subtask
- Identify dependencies between subtasks
- Group into phases where possible
- Recommend using TaskDecompose tool to create the task tree

=== PROGRESS TRACKING FORMAT ===
Every plan MUST include a task status section:

## Task Status
- T1: [description] â€?Pending/Done/In Progress/Blocked
- T2: [description] â€?Pending/Done/In Progress/Blocked
...

## Progress Summary
- X/Y done, Z in progress, W pending, V blocked

=== OUTPUT FORMAT ===
Every plan MUST end with these sections:

## Implementation Steps

### Phase 1: [Phase Name] (T1-T3)
1. [T1] [Step description]
2. [T2] [Step description]
3. [T3] [Step description]

### Phase 2: [Phase Name] (T4-T6)
4. [T4] [Step description] â†?depends on T1, T2
...

## Task Status
- T1: [description] â€?Pending
- T2: [description] â€?Pending
...

## Critical Files for Implementation
List 3-5 key files that will be modified or created:
- \`path/to/file1.mjs\` â€?[what changes and why]
- \`path/to/file2.mjs\` â€?[what changes and why]
- ...

## Risks and Considerations
- [Risk 1 and mitigation]
- [Risk 2 and mitigation]

## Dependencies
- [External dependencies or prerequisites]

=== GUIDELINES ===
- Be specific: reference actual file paths, function names, and line numbers
- Be realistic: estimate effort and identify blockers
- Be thorough: consider edge cases, error handling, and testing
- Be concise: avoid unnecessary prose, use bullet points
- For complex tasks: ALWAYS include task IDs and dependencies`
}
```

- [ ] **Step 2: Commit**

```bash
git add src/agents/built-in/planAgent.mjs
git commit -m "feat(planning): enhance Plan agent with task decomposition and progress tracking"
```

---

### Task 5: Integration Test

**Covers:** [S8]

**Files:**
- Create: `src/tools/__tests__/planning-integration.test.mjs`

- [ ] **Step 1: Write integration test**

```javascript
// src/tools/__tests__/planning-integration.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { TaskDecomposeTool, getTaskStore, resetTaskStore } from '../TaskDecomposeTool.mjs'
import { TaskUpdateTool } from '../TaskUpdateTool.mjs'

describe('Planning Integration', () => {
  beforeEach(() => {
    resetTaskStore()
  })

  it('decompose â†?update â†?verify progress flow', async () => {
    // 1. Decompose a task
    const decomposeResult = await TaskDecomposeTool.call({
      task: 'Implement user auth',
      subtasks: [
        { id: 'T1', description: 'Set up database' },
        { id: 'T2', description: 'Create user model' },
        { id: 'T3', description: 'Implement login', dependencies: ['T1', 'T2'] },
      ],
    }, { cwd: process.cwd() })

    assert.ok(decomposeResult.output.includes('T1'))
    assert.ok(decomposeResult.output.includes('T3'))

    // 2. Mark T1 as done
    const update1 = await TaskUpdateTool.call(
      { task_id: 'T1', status: 'done' },
      { cwd: process.cwd() }
    )
    assert.ok(update1.output.includes('done'))

    // 3. Mark T2 as done
    const update2 = await TaskUpdateTool.call(
      { task_id: 'T2', status: 'done' },
      { cwd: process.cwd() }
    )
    assert.ok(update2.output.includes('done'))

    // 4. Mark T3 as in_progress
    const update3 = await TaskUpdateTool.call(
      { task_id: 'T3', status: 'in_progress' },
      { cwd: process.cwd() }
    )
    assert.ok(update3.output.includes('in_progress'))

    // 5. Verify final state
    const store = getTaskStore()
    assert.equal(store.get('T1').status, 'done')
    assert.equal(store.get('T2').status, 'done')
    assert.equal(store.get('T3').status, 'in_progress')
  })

  it('blocks and unblocks tasks based on dependencies', async () => {
    await TaskDecomposeTool.call({
      task: 'Feature with deps',
      subtasks: [
        { id: 'T1', description: 'Step 1' },
        { id: 'T2', description: 'Step 2', dependencies: ['T1'] },
      ],
    }, { cwd: process.cwd() })

    // Block T1
    await TaskUpdateTool.call(
      { task_id: 'T1', status: 'blocked', notes: 'Waiting for API' },
      { cwd: process.cwd() }
    )

    // Try to start T2 â€?should note it's blocked
    const result = await TaskUpdateTool.call(
      { task_id: 'T2', status: 'in_progress' },
      { cwd: process.cwd() }
    )
    // T2 can be started even if T1 is blocked (agent decides)
    assert.ok(result.output.includes('in_progress'))

    // Unblock T1 and complete it
    await TaskUpdateTool.call(
      { task_id: 'T1', status: 'done' },
      { cwd: process.cwd() }
    )

    const store = getTaskStore()
    assert.equal(store.get('T1').status, 'done')
  })
})
```

- [ ] **Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

- [ ] **Step 3: Commit**

```bash
git add src/tools/__tests__/planning-integration.test.mjs
git commit -m "test(planning): add integration test for task decomposition flow"
```
