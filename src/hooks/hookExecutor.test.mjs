import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import {
  execCommandHook,
  execHttpHook,
  MAX_HOOK_INPUT_BYTES,
  MAX_HOOK_OUTPUT_BYTES,
  MAX_HOOK_HTTP_RESPONSE_BYTES,
} from './hookExecutor.mjs'

async function withServer(handler) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

describe('hook executor resource boundaries', () => {
  let oldHookToken

  beforeEach(() => {
    oldHookToken = process.env.CHOVY_HOOK_TOKEN
    process.env.CHOVY_HOOK_TOKEN = 'secret-token'
  })

  afterEach(() => {
    if (oldHookToken === undefined) {
      delete process.env.CHOVY_HOOK_TOKEN
    } else {
      process.env.CHOVY_HOOK_TOKEN = oldHookToken
    }
  })

  it('rejects oversized command hook input before spawning', async () => {
    const result = await execCommandHook(
      { type: 'command', command: 'node -e "process.exit(1)"' },
      { payload: 'x'.repeat(MAX_HOOK_INPUT_BYTES) }
    )

    assert.equal(result.outcome, 'error')
    assert.match(result.message, /Hook input exceeded/)
    assert.equal(result.durationMs, 0)
  })

  it('bounds command hook stdout and reports truncation metadata', async () => {
    const command = `node -e "process.stdout.write('x'.repeat(${MAX_HOOK_OUTPUT_BYTES + 8192}))"`
    const result = await execCommandHook({ type: 'command', command }, {}, { timeoutMs: 10_000 })

    assert.equal(result.outputTruncated, true)
    assert.equal(result.outcome, 'non_blocking_error')
    assert.ok(Buffer.byteLength(result.stdout, 'utf-8') <= MAX_HOOK_OUTPUT_BYTES)
  })

  it('rejects oversized HTTP hook input before fetch', async () => {
    const result = await execHttpHook(
      { type: 'http', url: 'http://127.0.0.1:1' },
      { payload: 'x'.repeat(MAX_HOOK_INPUT_BYTES) }
    )

    assert.equal(result.outcome, 'error')
    assert.match(result.message, /Hook input exceeded/)
    assert.equal(result.durationMs, 0)
  })

  it('bounds HTTP hook response bodies and ignores non-string headers', async () => {
    let receivedToken = ''
    let receivedBadHeader = ''
    const server = await withServer((req, res) => {
      receivedToken = req.headers['x-token'] || ''
      receivedBadHeader = req.headers['x-bad'] || ''
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ payload: 'x'.repeat(MAX_HOOK_HTTP_RESPONSE_BYTES + 8192) }))
    })

    try {
      const result = await execHttpHook(
        {
          type: 'http',
          url: server.url,
          headers: {
            'X-Token': '$CHOVY_HOOK_TOKEN',
            'X-Bad': 123,
          },
          allowedEnvVars: ['CHOVY_HOOK_TOKEN'],
        },
        { ok: true }
      )

      assert.equal(receivedToken, 'secret-token')
      assert.equal(receivedBadHeader, '')
      assert.equal(result.outcome, 'success')
      assert.equal(result.responseTruncated, true)
      assert.equal(result.data, null)
    } finally {
      await server.close()
    }
  })
})
