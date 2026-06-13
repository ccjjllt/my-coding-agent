import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { BACKEND_TYPES, detectBackend, isTmuxAvailable } from './swarmRunner.mjs'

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
})
