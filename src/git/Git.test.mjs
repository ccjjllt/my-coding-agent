import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { createGit } from './Git.mjs'

async function withTempDir(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'git-api-'))
  try {
    return await fn(cwd)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

describe('Git API command boundary', () => {
  it('passes shell-looking arguments as argv data', async () => withTempDir(async (cwd) => {
    const git = createGit(cwd)
    await git.run(['init'])
    await git.run(['config', 'user.email', 'test@example.com'])
    await git.run(['config', 'user.name', 'Test User'])

    const marker = 'git-api-hacked.txt'
    const result = await git.run(['commit', '--allow-empty', '-m', `message; touch ${marker}`])

    assert.equal(result.error, undefined)
    assert.equal(existsSync(join(cwd, marker)), false)
  }))

  it('rejects non-string argv entries before spawning git', async () => withTempDir(async (cwd) => {
    const git = createGit(cwd)
    const result = await git.run(['status', 123])

    assert.ok(result.error)
    assert.match(result.stderr, /array of strings/)
  }))
})
