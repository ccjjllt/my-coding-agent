import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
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

describe('ConfigTool durability boundaries', () => {
  it('fails instead of overwriting malformed project config', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'config-tool-malformed-'))
    try {
      const configDir = join(cwd, '.cc')
      const configPath = join(configDir, 'cc.json')
      mkdirSync(configDir, { recursive: true })
      writeFileSync(configPath, '{bad json', 'utf-8')

      const result = await ConfigTool.call({
        action: 'set',
        key: 'model',
        value: 'minimax/MiniMax-M2.7',
        scope: 'project',
      }, { cwd })

      assert.equal(result.isError, true)
      assert.match(result.output, /Failed to parse config file/)
      assert.equal(await readFile(configPath, 'utf-8'), '{bad json')
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('fails on invalid project config shape', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'config-tool-shape-'))
    try {
      const configDir = join(cwd, '.cc')
      const configPath = join(configDir, 'cc.json')
      mkdirSync(configDir, { recursive: true })
      writeFileSync(configPath, '[]', 'utf-8')

      const result = await ConfigTool.call({ action: 'list', scope: 'project' }, { cwd })

      assert.equal(result.isError, true)
      assert.match(result.output, /Config file must contain a JSON object/)
      assert.equal(await readFile(configPath, 'utf-8'), '[]')
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('deletes nested config values atomically without exposing sibling secrets', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'config-tool-delete-'))
    try {
      const context = { cwd }
      await ConfigTool.call({ action: 'set', key: 'provider.mini.apiKey', value: 'secret', scope: 'project' }, context)
      await ConfigTool.call({ action: 'set', key: 'provider.mini.model', value: 'MiniMax-M2.7', scope: 'project' }, context)

      const result = await ConfigTool.call({ action: 'delete', key: 'provider.mini.model', scope: 'project' }, context)

      assert.equal(result.isError, undefined)
      assert.equal(result.metadata.atomic, true)
      const listResult = await ConfigTool.call({ action: 'list', scope: 'project' }, context)
      assert.match(listResult.output, /\[REDACTED\]/)
      assert.doesNotMatch(listResult.output, /secret/)
      assert.doesNotMatch(listResult.output, /MiniMax-M2\.7/)
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})
