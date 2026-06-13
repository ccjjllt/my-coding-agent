import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'fs/promises'
import { join, resolve } from 'path'
import { tmpdir } from 'os'
import { SessionManager } from './SessionManager.mjs'
import { SessionRuntimeBridge } from './SessionRuntimeBridge.mjs'

function createBridge(root, cwd) {
  const manager = new SessionManager({ dataDir: root, cwd }).init()
  return new SessionRuntimeBridge({ cwd, manager })
}

test('SessionRuntimeBridge creates, saves, and restores runtime messages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chovy-session-'))
  const cwd = join(root, 'workspace')
  const bridge = createBridge(root, cwd)

  try {
    const session = bridge.start({ title: 'Bridge Test' })
    bridge.saveMessages([
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'hello' }] },
      { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
    ], session.id)

    const restored = bridge.loadMessages(session.id)
    assert.equal(restored.messages.length, 2)
    assert.equal(restored.messages[0].content[0].text, 'hello')
    assert.equal(restored.messages[1].content[0].text, 'hi')
    assert.equal(restored.compactSummary, null)
    assert.equal(bridge.manager.getSession(session.id).directory, resolve(cwd))
  } finally {
    bridge.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('SessionRuntimeBridge continues latest session and forks from it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chovy-session-'))
  const cwd = join(root, 'workspace')
  const bridge = createBridge(root, cwd)

  try {
    const original = bridge.start({ title: 'Original' })
    bridge.saveMessages([
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'original text' }] },
    ], original.id)

    const continued = bridge.start({ continueLast: true })
    assert.equal(continued.id, original.id)

    const forked = bridge.start({ continueLast: true, fork: true })
    assert.notEqual(forked.id, original.id)
    assert.equal(forked.metadata.forkedFrom, original.id)

    const forkedMessages = bridge.loadMessages(forked.id).messages
    assert.equal(forkedMessages.length, 1)
    assert.equal(forkedMessages[0].content[0].text, 'original text')
  } finally {
    bridge.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('SessionRuntimeBridge persists compact summaries separately from live messages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chovy-session-'))
  const cwd = join(root, 'workspace')
  const bridge = createBridge(root, cwd)

  try {
    const session = bridge.start({ title: 'Compact Test' })
    bridge.saveMessages([
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'tail message' }] },
    ], session.id, { compactSummary: 'older conversation summary', model: 'test-model' })

    const restored = bridge.loadMessages(session.id)
    assert.equal(restored.compactSummary, 'older conversation summary')
    assert.equal(restored.messages.length, 1)
    assert.equal(restored.messages[0].content[0].text, 'tail message')
  } finally {
    bridge.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('SessionRuntimeBridge does not persist synthetic compact summary as an editable turn', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chovy-session-'))
  const cwd = join(root, 'workspace')
  const bridge = createBridge(root, cwd)

  try {
    const session = bridge.start({ title: 'Synthetic Summary Test' })
    bridge.saveMessages([
      { type: 'user', role: 'user', content: [{ type: 'text', text: '[Summary]\nolder conversation summary' }] },
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'tail message' }] },
    ], session.id, { compactSummary: 'older conversation summary', model: 'test-model' })

    const restored = bridge.loadMessages(session.id)
    assert.equal(restored.compactSummary, 'older conversation summary')
    assert.deepEqual(restored.messages.map(message => message.content[0].text), ['tail message'])
  } finally {
    bridge.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('SessionRuntimeBridge requires a source when forking', async () => {
  const root = await mkdtemp(join(tmpdir(), 'chovy-session-'))
  const cwd = join(root, 'workspace')
  const bridge = createBridge(root, cwd)

  try {
    assert.throws(() => bridge.start({ fork: true }), /requires/)
  } finally {
    bridge.close()
    await rm(root, { recursive: true, force: true })
  }
})
