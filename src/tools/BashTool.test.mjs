import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { BashTool, MAX_BASH_OUTPUT_BYTES, resolveShellCommand } from './BashTool.mjs'

describe('BashTool', () => {
  it('honors an explicit CHOVY_SHELL override', () => {
    const resolved = resolveShellCommand('echo ok', { CHOVY_SHELL: '/bin/custom-sh' })

    assert.deepEqual(resolved, { file: '/bin/custom-sh', args: ['-c', 'echo ok'], name: '/bin/custom-sh' })
  })

  it('classifies read-only command prefixes on command boundaries', () => {
    assert.equal(BashTool.isReadOnly({ command: 'ls src' }), true)
    assert.equal(BashTool.isConcurrencySafe({ command: 'git status --short' }), true)
    assert.equal(BashTool.isReadOnly({ command: 'lsfoo src' }), false)
    assert.equal(BashTool.isConcurrencySafe({ command: 'git statusx' }), false)
  })

  it('executes a simple command through the resolved shell and reports metadata', async () => {
    const result = await BashTool.call(
      { command: 'node -e "console.log(40 + 2)"', timeout: 20000 },
      { cwd: process.cwd(), signal: new AbortController().signal },
    )

    assert.equal(result.isError || false, false)
    assert.match(result.output, /42/)
    assert.ok(result.metadata.shell)
    assert.equal(result.metadata.exitCode, 0)
  })

  it('returns an aborted result when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))

    const result = await BashTool.call(
      { command: 'node -e "console.log(1)"', timeout: 20000 },
      { cwd: process.cwd(), signal: controller.signal },
    )

    assert.equal(result.isError, true)
    assert.equal(result.metadata.aborted, true)
    assert.match(result.output, /cancelled/)
  })

  it('returns a tool error when the configured shell cannot start', async () => {
    const previous = process.env.CHOVY_SHELL
    process.env.CHOVY_SHELL = process.platform === 'win32'
      ? 'Z:\\missing-chovy-shell\\shell.exe'
      : '/missing-chovy-shell/shell'

    try {
      const result = await BashTool.call(
        { command: 'echo ok', timeout: 20000 },
        { cwd: process.cwd(), signal: new AbortController().signal },
      )

      assert.equal(result.isError, true)
      assert.match(result.output, /Failed to start shell/)
      assert.equal(result.metadata.shell, process.env.CHOVY_SHELL)
    } finally {
      if (previous === undefined) delete process.env.CHOVY_SHELL
      else process.env.CHOVY_SHELL = previous
    }
  })

  it('stops commands that exceed the output byte limit', async () => {
    const result = await BashTool.call(
      { command: `node -e "process.stdout.write('x'.repeat(${MAX_BASH_OUTPUT_BYTES + 50_000}))"`, timeout: 20000 },
      { cwd: process.cwd(), signal: new AbortController().signal },
    )

    assert.equal(result.isError, true)
    assert.equal(result.metadata.outputTruncated, true)
    assert.equal(result.metadata.maxOutputBytes, MAX_BASH_OUTPUT_BYTES)
    assert.ok(result.output.length < MAX_BASH_OUTPUT_BYTES + 1000)
    assert.match(result.output, /output exceeded/)
  })

  it('returns a timed out result for long-running foreground commands', async () => {
    const result = await BashTool.call(
      { command: 'node -e "setTimeout(() => {}, 5000)"', timeout: 100 },
      { cwd: process.cwd(), signal: new AbortController().signal },
    )

    assert.equal(result.isError, true)
    assert.equal(result.metadata.timedOut, true)
    assert.match(result.output, /timed out/)
  })
})
