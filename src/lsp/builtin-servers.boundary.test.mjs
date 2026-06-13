import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  bashLS,
  clangd,
  dartLS,
  gopls,
  hasExecutable,
  pyright,
  rustAnalyzer,
  terraformLS,
  vueLS,
  zls,
} from './builtin-servers.mjs'

async function withEmptyPath(fn) {
  const oldPath = process.env.PATH
  const oldWinPath = process.env.Path
  const emptyDir = mkdtempSync(join(tmpdir(), 'lsp-empty-path-'))

  process.env.PATH = emptyDir
  if (process.platform === 'win32') process.env.Path = emptyDir
  try {
    return await fn(emptyDir)
  } finally {
    if (oldPath === undefined) delete process.env.PATH
    else process.env.PATH = oldPath
    if (oldWinPath === undefined) delete process.env.Path
    else process.env.Path = oldWinPath
  }
}

describe('LSP executable detection boundary', () => {
  it('rejects shell-looking executable names before lookup', () => {
    assert.equal(hasExecutable('node; echo pwned'), false)
    assert.equal(hasExecutable('git && echo pwned'), false)
    assert.equal(hasExecutable(''), false)
  })

  it('does not report executable-backed LSP servers as available when binaries are missing', async () => {
    await withEmptyPath(async (cwd) => {
      const servers = [pyright, gopls, rustAnalyzer, clangd, bashLS, vueLS, dartLS, zls, terraformLS]
      for (const server of servers) {
        assert.equal(await server.checkAvailable(cwd), false, `${server.name} should be unavailable`)
      }
    })
  })
})
