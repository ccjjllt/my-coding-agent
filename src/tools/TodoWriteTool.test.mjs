import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { TodoWriteTool } from './TodoWriteTool.mjs'

function withTempDir(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'todowrite-tool-'))
  return Promise.resolve(fn(cwd)).finally(() => rmSync(cwd, { recursive: true, force: true }))
}

describe('TodoWriteTool', () => {
  it('writes TODO.md through the atomic write path without temp files', async () => withTempDir(async (cwd) => {
    const result = await TodoWriteTool.call({ items: ['ship release gate', 'verify provider matrix'] }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.count, 2)
    assert.equal(readFileSync(join(cwd, 'TODO.md'), 'utf-8'), '# TODO\n\n- [ ] ship release gate\n- [ ] verify provider matrix\n')
    assert.deepEqual(readdirSync(cwd).sort(), ['TODO.md'])
  }))

  it('appends to existing TODO.md through the same durable path', async () => withTempDir(async (cwd) => {
    await TodoWriteTool.call({ items: ['first'] }, { cwd })
    await TodoWriteTool.call({ items: ['second'], append: true }, { cwd })

    const text = readFileSync(join(cwd, 'TODO.md'), 'utf-8')
    assert.match(text, /- \[ \] first/)
    assert.match(text, /- \[ \] second/)
    assert.deepEqual(readdirSync(cwd).sort(), ['TODO.md'])
  }))

  it('fails instead of overwriting an unreadable existing TODO.md target', async () => withTempDir(async (cwd) => {
    mkdirSync(join(cwd, 'TODO.md'))

    const result = await TodoWriteTool.call({ items: ['do not overwrite'], append: true }, { cwd })

    assert.equal(result.isError, true)
    assert.match(result.output, /Failed to read existing TODO file/)
    assert.deepEqual(readdirSync(cwd).sort(), ['TODO.md'])
  }))
})
