import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import {
  consumeEarlyInput,
  hasEarlyInput,
  isCapturingEarlyInput,
  resetEarlyInputForTesting,
  startCapturingEarlyInput,
  stopCapturingEarlyInput,
} from './TUIEarlyInput.mjs'

class FakeStdin extends EventEmitter {
  constructor() {
    super()
    this.isTTY = true
    this.isRaw = false
    this.queue = []
    this.calls = []
  }

  setEncoding(value) { this.calls.push(['encoding', value]) }
  setRawMode(value) { this.calls.push(['raw', value]); this.isRaw = value }
  resume() { this.calls.push(['resume']) }
  ref() { this.calls.push(['ref']) }
  read() { return this.queue.length ? this.queue.shift() : null }
  push(chunk) {
    this.queue.push(chunk)
    this.emit('readable')
  }
}

afterEach(() => {
  resetEarlyInputForTesting()
})

describe('TUIEarlyInput', () => {
  it('captures startup typing and consumes it as prompt text', () => {
    const stdin = new FakeStdin()

    assert.equal(startCapturingEarlyInput({ stdin, argv: ['node', 'bin/tui.mjs'] }), true)
    stdin.push('hel')
    stdin.push('lo\x7f!\r\x1b[A')

    assert.equal(isCapturingEarlyInput(), true)
    assert.equal(hasEarlyInput(), true)
    assert.equal(consumeEarlyInput(), 'hell!')
    assert.equal(isCapturingEarlyInput(), false)
    assert.equal(stdin.listenerCount('readable'), 0)
  })

  it('skips capture for non-interactive or print-mode sessions', () => {
    const stdin = new FakeStdin()
    assert.equal(startCapturingEarlyInput({ stdin: { ...stdin, isTTY: false }, argv: [] }), false)
    assert.equal(startCapturingEarlyInput({ stdin, argv: ['node', 'bin/tui.mjs', '--print'] }), false)
  })

  it('restores the previous raw mode when startup exits before Ink owns stdin', () => {
    const stdin = new FakeStdin()
    stdin.isRaw = false

    assert.equal(startCapturingEarlyInput({ stdin, argv: [] }), true)
    stopCapturingEarlyInput({ restoreRawMode: true })

    assert.deepEqual(stdin.calls.filter(call => call[0] === 'raw'), [
      ['raw', true],
      ['raw', false],
    ])
  })
})
