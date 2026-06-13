import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { TaskTool } from '../TaskTool.mjs'

describe('TaskTool', () => {
  it('persists task operations and hides terminal tasks by default', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'task-tool-'))
    const context = { cwd, sessionId: 'ses-task-tool' }

    try {
      const created = await TaskTool.call({
        operation: { action: 'create', summary: 'Implement workflow runtime' },
      }, context)
      assert.equal(created.metadata.id, 'T1')
      assert.equal(created.metadata.status, 'open')

      const started = await TaskTool.call({
        operation: { action: 'start', id: 'T1' },
      }, context)
      assert.deepEqual(started.metadata, { id: 'T1', status: 'in_progress' })

      await TaskTool.call({ operation: { action: 'done', id: 'T1' } }, context)

      const visible = await TaskTool.call({ operation: { action: 'list' } }, context)
      assert.equal(visible.output, 'No tasks')
      assert.deepEqual(visible.metadata, { count: 0, ids: [] })

      const all = await TaskTool.call({
        operation: { action: 'list', include_terminal: true },
      }, context)
      assert.match(all.output, /T1 done - Implement workflow runtime/)
      assert.deepEqual(all.metadata, { count: 1, ids: ['T1'] })
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})
