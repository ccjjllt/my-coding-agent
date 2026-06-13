import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ProactiveAgent } from './ProactiveAgent.mjs'

function waitForEvent(emitter, event) {
  return new Promise(resolve => emitter.once(event, resolve))
}

describe('ProactiveAgent background tasks', () => {
  it('runs a background task through the resolved shell', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-proactive-'))
    const agent = new ProactiveAgent({ cwd, taskTimeoutMs: 5000 })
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
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('cancels the child process and preserves cancelled status', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-proactive-'))
    const agent = new ProactiveAgent({ cwd, taskTimeoutMs: 5000 })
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
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('fails and truncates tasks that exceed the output byte limit', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'chovy-proactive-'))
    const agent = new ProactiveAgent({ cwd, taskTimeoutMs: 5000, maxTaskOutputBytes: 1024 })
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
      rmSync(cwd, { recursive: true, force: true })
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
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('rejects invalid command strings before spawning', () => {
    const agent = new ProactiveAgent()

    assert.throws(() => agent.startBackgroundTask('empty', ''), /non-empty string/)
    assert.throws(() => agent.startBackgroundTask('nul', 'echo ok\0echo bad'), /NUL/)
  })
})
