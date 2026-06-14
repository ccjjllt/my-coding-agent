import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ProactiveAgent } from './ProactiveAgent.mjs'

function waitForEvent(emitter, event) {
  return new Promise(resolve => emitter.once(event, resolve))
}

// Windows: a freshly spawned child process may briefly hold the temp dir,
// causing rmSync to throw EPERM. Retry a few times with short waits so the
// handle can release. Test verdicts come from assertions; cleanup failures
// must not pollute results.
function safeRemove(dir) {
  let lastErr = null
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (err) {
      lastErr = err
      if (err && (err.code === 'ENOTEMPTY' || err.code === 'EPERM' || err.code === 'EBUSY')) {
        // Brief synchronous wait before retrying (test-only; avoids async cleanup).
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
        continue
      }
      throw err
    }
  }
  // Final attempt still failed: ignore. Assertions decide the test outcome.
  void lastErr
}

describe('ProactiveAgent background tasks', () => {
  it('runs a background task through the resolved shell', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-proactive-'))
    const agent = new ProactiveAgent({ cwd, taskTimeoutMs: 20000 })
    try {
      const completed = waitForEvent(agent, 'task:complete')
      const id = agent.startBackgroundTask('ok', 'node -e "console.log(42)"')
      const task = await completed

      assert.equal(task.id, id)
      assert.equal(task.status, 'completed')
      assert.equal(task.exitCode, 0)
      assert.match(task.output, /42/)
      assert.ok(task.shell)
      assert.equal(agent.getTaskStatus(id), task)
    } finally {
      safeRemove(cwd)
    }
  })

  it('cancels the child process and preserves cancelled status', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-proactive-'))
    const agent = new ProactiveAgent({ cwd, taskTimeoutMs: 20000 })
    try {
      const cancelled = waitForEvent(agent, 'task:cancel')
      const id = agent.startBackgroundTask('slow', 'node -e "setTimeout(() => {}, 5000)"')

      assert.equal(agent.cancelTask(id), true)
      const task = await cancelled

      await new Promise(resolve => setTimeout(resolve, 50))
      assert.equal(task.status, 'cancelled')
      assert.equal(task.cancelled, true)
      assert.equal(agent.getTaskStatus(id).status, 'cancelled')
      assert.equal(agent._taskProcesses.has(id), false)
    } finally {
      safeRemove(cwd)
    }
  })

  it('fails and truncates tasks that exceed the output byte limit', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-proactive-'))
    const agent = new ProactiveAgent({ cwd, taskTimeoutMs: 20000, maxTaskOutputBytes: 1024 })
    try {
      const completed = waitForEvent(agent, 'task:complete')
      const id = agent.startBackgroundTask('loud', 'node -e "process.stdout.write(\'x\'.repeat(4096))"')
      const task = await completed

      assert.equal(task.id, id)
      assert.equal(task.status, 'failed')
      assert.equal(task.outputTruncated, true)
      assert.equal(task.outputBytes, 1024)
      assert.match(task.output, /Output truncated/)
    } finally {
      safeRemove(cwd)
    }
  })

  it('fails timed-out tasks after the child process exits', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-proactive-'))
    const agent = new ProactiveAgent({ cwd, taskTimeoutMs: 50 })
    try {
      const completed = waitForEvent(agent, 'task:complete')
      const id = agent.startBackgroundTask('timeout', 'node -e "setTimeout(() => {}, 5000)"')
      const task = await completed

      assert.equal(task.id, id)
      assert.equal(task.status, 'failed')
      assert.equal(task.timedOut, true)
      assert.equal(task.exitCode, -1)
      assert.equal(agent._taskProcesses.has(id), false)
      assert.match(task.output, /Timed out/)
    } finally {
      safeRemove(cwd)
    }
  })

  it('rejects invalid command strings before spawning', () => {
    const agent = new ProactiveAgent()

    assert.throws(() => agent.startBackgroundTask('empty', ''), /non-empty string/)
    assert.throws(() => agent.startBackgroundTask('nul', 'echo ok\0echo bad'), /NUL/)
  })
})
