import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { spawnSync } from 'child_process'

import { runGitDiff } from './safeDiff.mjs'

async function withGitRepo(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'safe-diff-'))
  const run = (args) => spawnSync('git', args, { cwd, encoding: 'utf-8' })
  try {
    assert.equal(run(['init']).status, 0)
    run(['config', 'user.email', 'test@example.com'])
    run(['config', 'user.name', 'Test User'])
    return await fn(cwd, run)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

describe('runGitDiff', () => {
  it('passes shell-looking paths as git argv data', async () => withGitRepo(async (cwd, git) => {
    const fileName = 'notes; touch hacked.txt'
    writeFileSync(join(cwd, fileName), 'before\n', 'utf-8')
    assert.equal(git(['add', fileName]).status, 0)
    assert.equal(git(['commit', '-m', 'initial']).status, 0)
    writeFileSync(join(cwd, fileName), 'after\n', 'utf-8')

    const result = await runGitDiff(cwd, fileName)

    assert.equal(result.isError, false)
    assert.match(result.stdout, /after/)
    assert.equal(existsSync(join(cwd, 'hacked.txt')), false)
  }))

  it('rejects paths outside the workspace before spawning git', async () => withGitRepo(async (cwd) => {
    const result = await runGitDiff(cwd, '..')

    assert.equal(result.isError, true)
    assert.equal(result.metadata.pathOutsideWorkspace, true)
  }))
})
