import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { copyToClipboard, getClipboardCandidates } from './clipboard.mjs'

describe('clipboard utility', () => {
  it('selects platform-specific clipboard commands', () => {
    assert.deepEqual(getClipboardCandidates('win32'), [['clip', []]])
    assert.deepEqual(getClipboardCandidates('darwin'), [['pbcopy', []]])
    assert.deepEqual(getClipboardCandidates('linux')[0], ['wl-copy', []])
  })

  it('copies using argv-safe spawnSync candidates', () => {
    const calls = []
    const ok = copyToClipboard('hello', {
      candidates: [['missing-copy', []], ['real-copy', ['--flag']]],
      spawnSyncImpl: (cmd, args, options) => {
        calls.push({ cmd, args, input: options.input, stdio: options.stdio })
        return { status: cmd === 'real-copy' ? 0 : 1 }
      },
    })

    assert.equal(ok, true)
    assert.deepEqual(calls.map(c => c.cmd), ['missing-copy', 'real-copy'])
    assert.deepEqual(calls[1].args, ['--flag'])
    assert.equal(calls[1].input, 'hello')
    assert.deepEqual(calls[1].stdio, ['pipe', 'ignore', 'ignore'])
  })

  it('returns false when candidates fail or throw', () => {
    const ok = copyToClipboard('hello', {
      candidates: [['bad-copy', []], ['throw-copy', []]],
      spawnSyncImpl: (cmd) => {
        if (cmd === 'throw-copy') throw new Error('missing')
        return { status: 1 }
      },
    })

    assert.equal(ok, false)
  })
})
