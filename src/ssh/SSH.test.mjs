import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { SSHClient } from './SSH.mjs'

describe('SSHClient command boundary', () => {
  it('validates port values before constructing argv', () => {
    assert.throws(() => new SSHClient({ host: 'example.com', port: 0 }), /port/)
    assert.throws(() => new SSHClient({ host: 'example.com', port: 70000 }), /port/)
    assert.throws(() => new SSHClient({ host: 'example.com', port: 'bad' }), /port/)
  })

  it('rejects invalid host, user, command, and path values before spawning', async () => {
    const missingHost = new SSHClient({ host: '', user: 'me' })
    await assert.rejects(() => missingHost.exec('echo ok'), /SSH host/)

    const missingUser = new SSHClient({ host: 'example.com', user: '' })
    await assert.rejects(() => missingUser.exec('echo ok'), /SSH user/)

    const client = new SSHClient({ host: 'example.com', user: 'me' })
    await assert.rejects(() => client.exec(''), /SSH command/)
    await assert.rejects(() => client.exec('echo ok\0echo bad'), /SSH command/)
    await assert.rejects(() => client.upload('', '/tmp/remote'), /localPath/)
    await assert.rejects(() => client.download('/tmp/remote\0bad', '/tmp/local'), /remotePath/)
  })

  it('returns structured connection failure from test()', async () => {
    const client = new SSHClient({ host: '', user: 'me' })
    const result = await client.test()

    assert.equal(result.connected, false)
    assert.match(result.error, /SSH host/)
  })
})
