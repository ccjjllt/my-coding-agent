import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  black,
  cargofmt,
  clangFormat,
  dartFormat,
  gofmt,
  hasExecutable,
  ktlint,
  ruff,
  rustfmt,
  shfmt,
  zigFmt,
} from './builtin-formatters.mjs'

async function withEmptyPath(fn) {
  const oldPath = process.env.PATH
  const oldWinPath = process.env.Path
  const emptyDir = mkdtempSync(join(tmpdir(), 'formatter-empty-path-'))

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

describe('formatter executable detection boundary', () => {
  it('rejects shell-looking executable names before lookup', () => {
    assert.equal(hasExecutable('node; echo pwned'), false)
    assert.equal(hasExecutable('git && echo pwned'), false)
    assert.equal(hasExecutable(''), false)
  })

  it('does not report executable-backed formatters as available when binaries are missing', async () => {
    await withEmptyPath(async (cwd) => {
      writeFileSync(join(cwd, 'Cargo.toml'), '[package]\nname = "x"\nversion = "0.0.0"\n')
      writeFileSync(join(cwd, '.clang-format'), 'BasedOnStyle: LLVM\n')

      const formatters = [ruff, black, gofmt, rustfmt, cargofmt, clangFormat, ktlint, dartFormat, zigFmt, shfmt]
      for (const formatter of formatters) {
        assert.equal(await formatter.checkAvailable(cwd), false, `${formatter.name} should be unavailable`)
      }
    })
  })
})
