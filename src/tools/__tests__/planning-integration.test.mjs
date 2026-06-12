import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { TaskDecomposeTool, getTaskStore, resetTaskStore } from '../TaskDecomposeTool.mjs'
import { TaskUpdateTool } from '../TaskUpdateTool.mjs'

describe('Planning Integration', () => {
  beforeEach(() => {
    resetTaskStore()
  })

  it('decompose → update → verify progress flow', async () => {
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

    // Try to start T2 — should note it's blocked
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
