import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Shell, MAX_SHELL_OUTPUT_BYTES } from './Shell.mjs'

describe('Shell command boundary', () => {
  it('rejects shell-looking executable names before lookup', () => {
    const shell = new Shell()
    assert.equal(shell._findExecutable('node; echo pwned'), null)
    assert.equal(shell._findExecutable('git && echo pwned'), null)
  })

  it('runs synchronous commands through argv shell invocation', () => {
    const shell = new Shell()
    const result = shell.execSync('node -e "console.log(process.argv.length >= 0 ? \'ok\' : \'bad\')"')
    assert.equal(result.exitCode, 0)
    assert.equal(result.stdout, 'ok')
  })

  it('bounds asynchronous shell output and cleans process tracking', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-shell-'))
    const shell = new Shell({ cwd })
    try {
      const command = 'node -e "process.stdout.write(\'x\'.repeat(1024 * 1024 + 8192))"'
      const result = await shell.exec(command, { timeout: 10_000 })
      assert.equal(result.outputTruncated, true)
      assert.ok(Buffer.byteLength(result.stdout, 'utf-8') <= MAX_SHELL_OUTPUT_BYTES)
      assert.equal(shell.listProcesses().length, 0)
    } finally {
      shell.killAll()
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})
