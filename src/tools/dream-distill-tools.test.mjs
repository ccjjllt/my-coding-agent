import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { DreamTool } from './DreamTool.mjs'
import { DistillTool } from './DistillTool.mjs'

function withTempDir(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'dream-distill-tools-'))
  return Promise.resolve(fn(cwd)).finally(() => rmSync(cwd, { recursive: true, force: true }))
}

describe('DreamTool and DistillTool error propagation', () => {
  it('marks dream manager failures as tool errors', async () => withTempDir(async (cwd) => {
    const result = await DreamTool.call({ operation: { action: 'run' } }, {
      cwd,
      dreamManager: {
        run: async () => ({ success: false, error: 'dream requires a configured LLM when memory signals exist' }),
        close() {},
      },
    })

    assert.equal(result.isError, true)
    assert.match(result.output, /Dream failed/)
    assert.equal(result.metadata.success, false)
  }))

  it('marks distill manager failures as tool errors', async () => withTempDir(async (cwd) => {
    const result = await DistillTool.call({ operation: { action: 'run' } }, {
      cwd,
      distillManager: {
        run: async () => ({ success: false, error: 'distill requires a configured LLM when recent sessions exist' }),
        close() {},
      },
    })

    assert.equal(result.isError, true)
    assert.match(result.output, /Distill failed/)
    assert.equal(result.metadata.success, false)
  }))
})
