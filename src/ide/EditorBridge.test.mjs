import test from 'node:test'
import assert from 'node:assert/strict'
import {
  appendPrompt,
  buildControlServerUrl,
  chooseControlPort,
  formatEditorFileReference,
  probeTUI,
} from './EditorBridge.mjs'
import { TUIControlServer } from '../tui/runtime/TUIControlServer.mjs'

test('chooseControlPort picks a deterministic port inside the editor bridge range', () => {
  assert.equal(chooseControlPort({ min: 1000, max: 1009, random: () => 0 }), 1000)
  assert.equal(chooseControlPort({ min: 1000, max: 1009, random: () => 0.5 }), 1005)
  assert.equal(chooseControlPort({ min: 1000, max: 1009, random: () => 1 }), 1009)
  assert.throws(() => chooseControlPort({ min: 20, max: 10 }), /Invalid port range/)
})

test('formatEditorFileReference encodes workspace-relative files and selections', () => {
  assert.equal(formatEditorFileReference('src/app.mjs'), '@src/app.mjs')
  assert.equal(formatEditorFileReference('src\\app.mjs'), '@src/app.mjs')
  assert.equal(formatEditorFileReference('src/app.mjs', { startLine: 4, endLine: 4 }), '@src/app.mjs#L5')
  assert.equal(formatEditorFileReference('src/app.mjs', { start: { line: 4 }, end: { line: 7 } }), '@src/app.mjs#L5-L8')
  assert.equal(formatEditorFileReference('src/app.mjs', { isEmpty: true, startLine: 4, endLine: 7 }), '@src/app.mjs')
  assert.throws(() => formatEditorFileReference('../secret.txt'), /inside the workspace/)
  assert.throws(() => formatEditorFileReference('D:/secret.txt'), /workspace-relative/)
})

test('buildControlServerUrl formats localhost and IPv6 endpoints', () => {
  assert.equal(buildControlServerUrl({ port: 27654 }), 'http://localhost:27654/app')
  assert.equal(buildControlServerUrl({ host: '127.0.0.1', port: 27654, path: 'tui/append-prompt' }), 'http://127.0.0.1:27654/tui/append-prompt')
  assert.equal(buildControlServerUrl({ host: '::1', port: 27654 }), 'http://[::1]:27654/app')
})

test('probeTUI and appendPrompt use the editor bridge HTTP protocol', async () => {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init })
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, url, method: init.method || 'GET' }
      },
    }
  }

  const app = await probeTUI({ port: 27654, fetchImpl })
  const appended = await appendPrompt({ port: 27654, text: 'In @src/app.mjs#L2-L4', submit: true, fetchImpl })

  assert.equal(app.url, 'http://localhost:27654/app')
  assert.equal(app.method, 'GET')
  assert.equal(appended.url, 'http://localhost:27654/tui/append-prompt')
  assert.equal(appended.method, 'POST')
  assert.deepEqual(JSON.parse(calls[1].init.body), { text: 'In @src/app.mjs#L2-L4', submit: true })
})

test('appendPrompt surfaces control server errors', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 400,
    async json() {
      return { ok: false, error: 'text is required' }
    },
  })

  await assert.rejects(
    () => appendPrompt({ port: 27654, text: '', fetchImpl }),
    err => err.message === 'text is required' && err.status === 400,
  )
})

test('editor bridge talks to a real TUI control server', async () => {
  const appended = []
  const server = await new TUIControlServer({
    port: 0,
    onAppendPrompt: async (text, options) => {
      appended.push({ text, options })
      return { text }
    },
  }).start()

  try {
    const app = await probeTUI({ port: server.port, host: '127.0.0.1' })
    const result = await appendPrompt({ port: server.port, host: '127.0.0.1', text: 'In @src/app.mjs#L3', submit: true })

    assert.equal(app.ok, true)
    assert.equal(app.app, 'chovy-code-tui')
    assert.equal(result.ok, true)
    assert.deepEqual(appended, [{ text: 'In @src/app.mjs#L3', options: { submit: true } }])
  } finally {
    await server.close()
  }
})

