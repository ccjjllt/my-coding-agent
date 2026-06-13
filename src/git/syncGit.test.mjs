import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { runGitSync } from './syncGit.mjs'
import { getGitStatus } from '../system-prompt/builder.mjs'
import { getGitInfo, isGitRepo } from '../setup/envCheck.mjs'

function withGitRepo(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'sync-git-'))
  try {
    assert.equal(runGitSync(['init'], { cwd }).status, 0)
    runGitSync(['config', 'user.email', 'test@example.com'], { cwd })
    runGitSync(['config', 'user.name', 'Test User'], { cwd })
    writeFileSync(join(cwd, 'README.md'), 'hello\n', 'utf-8')
    runGitSync(['add', 'README.md'], { cwd })
    assert.equal(runGitSync(['commit', '-m', 'initial'], { cwd }).status, 0)
    return fn(cwd)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

describe('sync git command boundary', () => {
  it('passes shell-looking arguments as argv data', () => withGitRepo((cwd) => {
    const marker = 'sync-git-hacked.txt'
    const result = runGitSync(['commit', '--allow-empty', '-m', `message; touch ${marker}`], { cwd })

    assert.equal(result.error, null)
    assert.equal(existsSync(join(cwd, marker)), false)
  }))

  it('rejects non-string argv entries before spawning git', () => withGitRepo((cwd) => {
    const result = runGitSync(['status', 123], { cwd })

    assert.equal(result.status, 1)
    assert.match(result.stderr, /array of strings/)
  }))

  it('feeds system prompt and environment git metadata through argv-safe git', () => withGitRepo((cwd) => {
    writeFileSync(join(cwd, 'README.md'), 'changed\n', 'utf-8')

    const status = getGitStatus(cwd)
    const info = getGitInfo(cwd)

    assert.ok(isGitRepo(cwd))
    assert.ok(status)
    assert.match(status.status, /README.md/)
    assert.ok(info.branch)
    assert.ok(info.commitHash)
    assert.equal(info.isClean, false)
  }))
})
