import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { CheckpointLoadTool } from './CheckpointLoadTool.mjs'
import { CheckpointSaveTool } from './CheckpointSaveTool.mjs'
import { NoteReadTool } from './NoteReadTool.mjs'
import { NoteWriteTool } from './NoteWriteTool.mjs'

function withTempDir(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'session-memory-tools-'))
  return Promise.resolve(fn(cwd)).finally(() => rmSync(cwd, { recursive: true, force: true }))
}

describe('session-scoped memory tools', () => {
  it('writes and reads notes for the active session id', async () => withTempDir(async (cwd) => {
    await NoteWriteTool.call({ content: 'session one note' }, { cwd, sessionId: 'session-one' })
    await NoteWriteTool.call({ content: 'session two note' }, { cwd, sessionId: 'session-two' })

    const one = await NoteReadTool.call({}, { cwd, sessionId: 'session-one' })
    const two = await NoteReadTool.call({}, { cwd, sessionId: 'session-two' })

    assert.match(one.output, /session one note/)
    assert.doesNotMatch(one.output, /session two note/)
    assert.match(two.output, /session two note/)
  }))

  it('saves checkpoints for the active session id and can load them back', async () => withTempDir(async (cwd) => {
    const saved = await CheckpointSaveTool.call({ activeIntent: 'ship TUI command surface' }, { cwd, sessionId: 'session-checkpoint' })
    const loaded = await CheckpointLoadTool.call({ sessionId: 'session-checkpoint' }, { cwd })
    const missing = await CheckpointLoadTool.call({ sessionId: saved.metadata.sessionId + '-other' }, { cwd })

    assert.deepEqual(saved.metadata, { sessionId: 'session-checkpoint' })
    assert.match(loaded.output, /ship TUI command surface/)
    assert.equal(missing.isError, true)
  }))
})
