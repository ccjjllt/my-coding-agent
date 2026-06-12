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
