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
