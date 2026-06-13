import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import { mkdtemp, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

import { VoiceInput } from './Voice.mjs'

function fakeProcess() {
  const proc = new EventEmitter()
  proc.stdout = new PassThrough()
  proc.stderr = new PassThrough()
  proc.killCalls = []
  proc.kill = signal => proc.killCalls.push(signal)
  return proc
}

async function audioFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-voice-'))
  const file = join(dir, 'audio.wav')
  await writeFile(file, 'fake audio')
  return file
}

describe('VoiceInput whisper boundary', () => {
  it('spawns whisper with argv arguments and parses json output', async () => {
    const audioPath = await audioFixture()
    const proc = fakeProcess()
    let spawned
    const voice = new VoiceInput({
      language: 'zh',
      spawnImpl: (cmd, args, options) => {
        spawned = { cmd, args, options }
        return proc
      },
    })

    const resultPromise = voice.transcribe(audioPath)
    proc.stdout.write(JSON.stringify({ text: 'ok', segments: [{ start: 0, end: 1 }] }))
    proc.emit('close', 0)
    const result = await resultPromise

    assert.equal(spawned.cmd, 'whisper')
    assert.equal(spawned.args[0], audioPath)
    assert.deepEqual(spawned.args.slice(1, 3), ['--language', 'zh'])
    assert.deepEqual(spawned.options.stdio, ['ignore', 'pipe', 'pipe'])
    assert.equal(result.text, 'ok')
    assert.equal(result.segments.length, 1)
  })

  it('rejects invalid audio and language values before spawning', async () => {
    const audioPath = await audioFixture()
    const voice = new VoiceInput({ spawnImpl: () => { throw new Error('should not spawn') } })

    await assert.rejects(() => voice.transcribe(''), /audioPath/)
    await assert.rejects(() => voice.transcribe(`${audioPath}\0bad`), /audioPath/)

    const invalidLanguage = new VoiceInput({ language: '', spawnImpl: () => { throw new Error('should not spawn') } })
    await assert.rejects(() => invalidLanguage.transcribe(audioPath), /language/)
  })

  it('terminates and rejects when output exceeds the configured cap', async () => {
    const audioPath = await audioFixture()
    const proc = fakeProcess()
    const voice = new VoiceInput({ maxOutputBytes: 4, spawnImpl: () => proc })

    const resultPromise = voice.transcribe(audioPath)
    proc.stdout.write('abcdef')
    proc.emit('close', null)

    await assert.rejects(() => resultPromise, /output exceeded 4 bytes/)
    assert.deepEqual(proc.killCalls, ['SIGTERM'])
  })

  it('terminates and rejects on timeout', async () => {
    const audioPath = await audioFixture()
    const proc = fakeProcess()
    const voice = new VoiceInput({ timeout: 5, spawnImpl: () => proc })

    const resultPromise = voice.transcribe(audioPath)
    await new Promise(resolve => setTimeout(resolve, 15))
    proc.emit('close', null)

    await assert.rejects(() => resultPromise, /timed out after 5ms/)
    assert.deepEqual(proc.killCalls, ['SIGTERM'])
  })
})
