import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import { mkdirSync, rmSync } from 'fs'
import { mkdir, mkdtemp, readFile, readdir } from 'fs/promises'
import { dirname, join } from 'path'
import { tmpdir } from 'os'

import { Daemon } from './Daemon.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

function fakeChild(pid = 12345) {
  const child = new EventEmitter()
  child.pid = pid
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.unrefCalls = 0
  child.unref = () => { child.unrefCalls += 1 }
  return child
}

async function daemonFixture(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-daemon-'))
  return new Daemon({
    pidFile: join(dir, 'agent.pid'),
    logFile: join(dir, 'agent.log'),
    stopGraceMs: 0,
    ...options,
  })
}

describe('Daemon process boundary', () => {
  it('validates command and argv before spawning', async () => {
    const daemon = await daemonFixture({ spawnImpl: () => { throw new Error('should not spawn') } })

    await assert.rejects(() => daemon.start('', []), /command/)
    await assert.rejects(() => daemon.start('node\0bad', []), /command/)
    await assert.rejects(() => daemon.start('node', 'bad'), /args/)
    await assert.rejects(() => daemon.start('node', ['ok', 'bad\0arg']), /args/)
  })

  it('starts with argv spawn, writes pid, and reports status through injected kill', async () => {
    const child = fakeChild(4321)
    let spawnCall
    const killCalls = []
    const daemon = await daemonFixture({
      spawnImpl: (cmd, args, options) => {
        spawnCall = { cmd, args, options }
        return child
      },
      killImpl: (pid, signal) => {
        killCalls.push([pid, signal])
        return true
      },
    })

    const result = await daemon.start('node', ['server.mjs'])
    child.emit('close', 0)

    assert.deepEqual(result, { started: true, pid: 4321 })
    assert.equal(spawnCall.cmd, 'node')
    assert.deepEqual(spawnCall.args, ['server.mjs'])
    assert.equal(spawnCall.options.detached, true)
    assert.deepEqual(spawnCall.options.stdio, ['ignore', 'pipe', 'pipe'])
    assert.equal(child.unrefCalls, 1)
    assert.equal(await readFile(daemon.pidFile, 'utf-8'), '4321')
    assert.deepEqual((await readdir(dirname(daemon.pidFile))).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])

    const status = await daemon.status()
    assert.deepEqual(status, { running: true, pid: 4321, name: 'cc-agent' })
    assert.deepEqual(killCalls.at(-1), [4321, 0])
  })

  it('fails before spawning when the log target is not appendable', async () => {
    let spawned = false
    const daemon = await daemonFixture({
      spawnImpl: () => {
        spawned = true
        return fakeChild(2468)
      },
    })
    await mkdir(daemon.logFile, { recursive: true })

    await assert.rejects(
      () => daemon.start('node', ['server.mjs']),
      /Daemon log file is not appendable/,
    )
    assert.equal(spawned, false)
  })

  it('stops running process and removes pid file', async () => {
    const child = fakeChild(9876)
    const killCalls = []
    const daemon = await daemonFixture({
      spawnImpl: () => child,
      killImpl: (pid, signal) => {
        killCalls.push([pid, signal])
        return true
      },
    })

    await daemon.start('node', [])
    const result = await daemon.stop()

    assert.deepEqual(result, { stopped: true })
    assert.deepEqual(killCalls.slice(-2), [[9876, 'SIGTERM'], [9876, 'SIGKILL']])
    assert.equal(await daemon.getPid(), null)
  })

  it('fails explicitly when stop cannot remove the pid file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chovy-daemon-pid-cleanup-'))
    const pidFile = join(dir, 'agent.pid')
    const daemon = new Daemon({
      pidFile,
      logFile: join(dir, 'agent.log'),
      stopGraceMs: 0,
      killImpl: (_pid, signal) => {
        if (signal === 'SIGTERM') {
          rmSync(pidFile, { force: true })
          mkdirSync(pidFile)
        }
        return true
      },
    })
    await atomicWriteFile(pidFile, '1357', 'utf-8')

    await assert.rejects(
      () => daemon.stop(),
      err => {
        assert.match(err.message, /Failed to remove pid daemon file/)
        assert.equal(err.path, pidFile)
        assert.ok(err.cause)
        assert.notEqual(err.code, 'ENOENT')
        return true
      }
    )
  })
})
