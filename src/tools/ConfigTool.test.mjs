import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { ConfigTool } from './ConfigTool.mjs'

describe('ConfigTool secret handling', () => {
  it('redacts sensitive config values in output and metadata while preserving stored values', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'config-tool-'))
    try {
      const context = { cwd }

      const setResult = await ConfigTool.call({
        action: 'set',
        key: 'provider.mimo.options.apiKey',
        value: 'sk-live-secret-value',
        scope: 'project',
      }, context)
      assert.equal(setResult.isError, undefined)
      assert.match(setResult.output, /\[REDACTED\]/)
      assert.doesNotMatch(setResult.output, /sk-live-secret-value/)
      assert.equal(setResult.metadata.value, '[REDACTED]')

      const raw = await readFile(join(cwd, '.cc', 'cc.json'), 'utf-8')
      assert.match(raw, /sk-live-secret-value/)

      const getResult = await ConfigTool.call({
        action: 'get',
        key: 'provider.mimo.options.apiKey',
        scope: 'project',
      }, context)
      assert.equal(getResult.output, '"[REDACTED]"')
      assert.equal(getResult.metadata.value, '[REDACTED]')

      const listResult = await ConfigTool.call({ action: 'list', scope: 'project' }, context)
      assert.match(listResult.output, /\[REDACTED\]/)
      assert.doesNotMatch(listResult.output, /sk-live-secret-value/)
      assert.equal(listResult.metadata.entries.provider.mimo.options.apiKey, '[REDACTED]')
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('redacts sensitive values in the tool-use display string', () => {
    const message = ConfigTool.renderToolUseMessage({
      action: 'set',
      key: 'apiKey',
      value: 'sk-visible-in-prompt',
    })

    assert.match(message, /\[REDACTED\]/)
    assert.doesNotMatch(message, /sk-visible-in-prompt/)
  })
})
