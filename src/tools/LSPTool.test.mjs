import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

import { LSPTool } from './LSPTool.mjs'
import { getExtendedTools } from './extended/index.mjs'

function withTempDir(fn) {
  const root = mkdtempSync(join(tmpdir(), 'lsp-tool-'))
  return Promise.resolve(fn(root)).finally(() => rmSync(root, { recursive: true, force: true }))
}

describe('LSPTool hardening', () => {
  it('runs node diagnostics with argv paths instead of shell interpolation', async () => withTempDir(async (cwd) => {
    const trickyName = 'sample$(touch hacked).mjs'
    writeFileSync(join(cwd, trickyName), 'export const value = 42\n', 'utf-8')

    const result = await LSPTool.call({ action: 'diagnostics', file: trickyName }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.output, 'No syntax errors')
    assert.equal(existsSync(join(cwd, 'hacked')), false)
  }))

  it('reports syntax diagnostics for invalid JavaScript', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'broken.mjs'), 'export const =\n', 'utf-8')

    const result = await LSPTool.call({ action: 'diagnostics', file: 'broken.mjs' }, { cwd })

    assert.equal(result.isError, true)
    assert.match(result.output, /SyntaxError|Unexpected token|Unexpected end/)
    assert.equal(result.metadata.exitCode, 1)
  }))

  it('rejects files outside the workspace', async () => withTempDir(async (root) => {
    const cwd = join(root, 'workspace')
    await mkdir(cwd)
    await writeFile(join(root, 'outside.mjs'), 'export const secret = 1\n', 'utf-8')

    const result = await LSPTool.call({ action: 'diagnostics', file: '..\\outside.mjs' }, { cwd })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.rejected, true)
    assert.match(result.output, /workspace/)
  }))

  it('returns an aborted result when the parent signal is already cancelled', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'sample.mjs'), 'export const value = 1\n', 'utf-8')
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))

    const result = await LSPTool.call({ action: 'diagnostics', file: 'sample.mjs' }, { cwd, signal: controller.signal })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.aborted, true)
    assert.match(result.output, /cancelled/)
  }))

  it('keeps the extended compatibility entry disabled while delegating to production LSP behavior', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'sample.mjs'), 'export const value = 1\n', 'utf-8')
    const lsp = getExtendedTools().find(tool => tool.name === 'LSP')

    assert.equal(lsp.isEnabled(), false)
    const result = await lsp.call({ action: 'diagnostics', file: 'sample.mjs' }, { cwd })
    assert.equal(result.output, 'No syntax errors')
  }))
})
