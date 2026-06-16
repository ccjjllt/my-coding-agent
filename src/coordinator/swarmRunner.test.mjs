import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PermissionContext } from '../services/permission.mjs'
import { BACKEND_TYPES, detectBackend, InProcessBackend, isTmuxAvailable } from './swarmRunner.mjs'

const tempDirs = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'chovy-swarm-runner-'))
  tempDirs.push(dir)
  return dir
}

describe('swarm backend detection boundary', () => {
  it('uses TMUX environment as an explicit tmux signal', async () => {
    const previous = process.env.TMUX
    process.env.TMUX = '/tmp/tmux-session'
    try {
      assert.equal(await detectBackend(), 'tmux')
    } finally {
      if (previous === undefined) delete process.env.TMUX
      else process.env.TMUX = previous
    }
  })

  it('returns only documented backend names', async () => {
    const previous = process.env.TMUX
    delete process.env.TMUX
    try {
      const backend = await detectBackend()
      assert.ok(BACKEND_TYPES.includes(backend))
      assert.equal(typeof isTmuxAvailable(), 'boolean')
    } finally {
      if (previous !== undefined) process.env.TMUX = previous
    }
  })

  it('spawns in-process agents with a conservative permission context bound to cwd by default', async () => {
    const cwd = makeTempDir()
    const backend = new InProcessBackend()

    const result = await backend.spawn({ agentId: 'agent-default-permission', cwd })
    const engine = backend.agents.get(result.agentId).engine

    assert.equal(engine.permissionCtx.mode, 'default')
    assert.equal(engine.permissionCtx.cwd, cwd)
  })

  it('spawns in-process agents with safe defaults when config is omitted', async () => {
    const backend = new InProcessBackend()

    const result = await backend.spawn()
    const engine = backend.agents.get(result.agentId).engine

    assert.equal(engine.permissionCtx.mode, 'default')
    assert.equal(engine.permissionCtx.cwd, process.cwd())
  })

  it('preserves explicit in-process backend permission modes', async () => {
    const cwd = makeTempDir()
    const backend = new InProcessBackend()

    const result = await backend.spawn({
      agentId: 'agent-explicit-permission',
      cwd,
      permissionMode: 'bypassPermissions',
    })
    const engine = backend.agents.get(result.agentId).engine

    assert.equal(engine.permissionCtx.mode, 'bypassPermissions')
    assert.equal(engine.permissionCtx.cwd, cwd)
  })

  it('reuses an injected permission context for in-process backend agents', async () => {
    const cwd = makeTempDir()
    const permissionCtx = new PermissionContext('dontAsk', { cwd })
    const backend = new InProcessBackend()

    const result = await backend.spawn({
      agentId: 'agent-injected-permission',
      cwd,
      permissionCtx,
    })
    const engine = backend.agents.get(result.agentId).engine

    assert.strictEqual(engine.permissionCtx, permissionCtx)
  })
})
