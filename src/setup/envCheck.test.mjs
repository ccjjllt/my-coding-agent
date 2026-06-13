import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { getGitInfo, isGitRepo } from './envCheck.mjs'
import { setup } from './setup.mjs'

function withTempDir(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'env-check-'))
  try {
    return fn(cwd)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

function fakeGitRunner(failCommand = null) {
  return (args) => {
    const command = args.join(' ')
    if (command === 'rev-parse --is-inside-work-tree') {
      return { stdout: 'true', stderr: '', status: 0, error: null }
    }
    if (failCommand && command === failCommand) {
      return {
        stdout: '',
        stderr: 'simulated git metadata failure',
        status: 128,
        signal: null,
        error: new Error('simulated git metadata failure'),
      }
    }
    if (command === 'rev-parse --abbrev-ref HEAD') {
      return { stdout: 'main', stderr: '', status: 0, error: null }
    }
    if (command === 'rev-parse --short HEAD') {
      return { stdout: 'abc1234', stderr: '', status: 0, error: null }
    }
    if (command === 'status --porcelain') {
      return { stdout: '', stderr: '', status: 0, error: null }
    }
    if (command === 'remote get-url origin') {
      return { stdout: '', stderr: 'no remote', status: 2, error: new Error('no remote') }
    }
    return { stdout: '', stderr: `unexpected ${command}`, status: 1, error: new Error(`unexpected ${command}`) }
  }
}

describe('environment git diagnostics', () => {
  it('keeps non-git directories compatible as empty git info', () => withTempDir((cwd) => {
    assert.equal(isGitRepo(cwd), false)
    assert.deepEqual(getGitInfo(cwd), {})
  }))

  it('returns structured diagnostics when git metadata fails inside a repository', () => withTempDir((cwd) => {
    const info = getGitInfo(cwd, { runGitSync: fakeGitRunner('status --porcelain') })

    assert.equal(info.cwd, cwd)
    assert.equal(info.command, 'git status --porcelain')
    assert.equal(info.status, 128)
    assert.equal(info.error, 'simulated git metadata failure')
  }))

  it('surfaces git metadata diagnostics through setup warnings', async () => withTempDir(async (cwd) => {
    const result = await setup({
      cwd,
      enableWatcher: false,
      gitRunner: fakeGitRunner('rev-parse --short HEAD'),
    })

    assert.equal(result.ok, true)
    assert.equal(result.gitInfo.command, 'git rev-parse --short HEAD')
    assert.ok(result.warnings.some(w => w.includes('Git metadata unavailable: git rev-parse --short HEAD: simulated git metadata failure')))
  }))
})
