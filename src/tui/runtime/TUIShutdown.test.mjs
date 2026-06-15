import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createTUIShutdown, resetTerminal, TERMINAL_RESET } from './TUIShutdown.mjs'

describe('TUIShutdown', () => {
  it('resets terminal modes only for TTY streams', () => {
    const writes = []
    const writeSync = (fd, text) => writes.push([fd, text])

    assert.equal(resetTerminal({ stream: { isTTY: false, fd: 9 }, writeSync }), false)
    assert.deepEqual(writes, [])

    assert.equal(resetTerminal({ stream: { isTTY: true, fd: 9 }, writeSync }), true)
    assert.deepEqual(writes, [[9, TERMINAL_RESET]])
  })

  it('unmounts and exits once even if shutdown is requested twice', async () => {
    const calls = []
    const shutdown = createTUIShutdown({
      instance: { unmount: () => calls.push('unmount') },
      stdout: { isTTY: true, fd: 1 },
      stderr: { write: text => calls.push(['stderr', text]) },
      writeSync: (fd, text) => calls.push(['reset', fd, text]),
      exit: code => calls.push(['exit', code]),
      setExitCode: code => calls.push(['exitCode', code]),
      timeoutMs: 20,
    })

    const first = shutdown.shutdown(0)
    const second = shutdown.shutdown(1, { finalMessage: 'ignored' })

    assert.equal(await first, true)
    assert.equal(await second, false)
    assert.deepEqual(calls, [
      ['exitCode', 0],
      ['reset', 1, TERMINAL_RESET],
      'unmount',
      ['exit', 0],
    ])
  })

  it('does not hang forever when the Ink unmount promise stalls', async () => {
    const calls = []
    const shutdown = createTUIShutdown({
      instance: { unmount: () => new Promise(() => {}) },
      stdout: { isTTY: true, fd: 1 },
      stderr: { write: text => calls.push(['stderr', text]) },
      writeSync: (fd, text) => calls.push(['reset', fd, text]),
      exit: code => calls.push(['exit', code]),
      setExitCode: code => calls.push(['exitCode', code]),
      timeoutMs: 5,
    })

    assert.equal(await shutdown.shutdown(143, { finalMessage: 'bye' }), true)
    assert.deepEqual(calls, [
      ['exitCode', 143],
      ['reset', 1, TERMINAL_RESET],
      ['stderr', 'bye\n'],
      ['exit', 143],
    ])
  })
})
