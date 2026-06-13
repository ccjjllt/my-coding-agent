import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { runTools } from './tool-orchestration.mjs'

const allowAll = { check: async () => ({ allowed: true }) }

describe('tool orchestration', () => {
  it('emits aborted without starting a tool when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('stop now'))
    let called = false
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => {
        called = true
        return { output: 'should not run' }
      },
    }

    const events = []
    for await (const event of runTools(
      [{ id: 'toolu_1', name: 'ReadOnly', input: {} }],
      [tool],
      { cwd: process.cwd(), signal: controller.signal },
      allowAll,
    )) {
      events.push(event)
    }

    assert.equal(called, false)
    assert.deepEqual(events, [{ type: 'aborted', data: { reason: 'stop now' } }])
  })

  it('stops before the next serial tool after abort', async () => {
    const controller = new AbortController()
    const calls = []
    const first = {
      name: 'WriteA',
      isReadOnly: () => false,
      call: async () => {
        calls.push('first')
        controller.abort(new Error('after first'))
        return { output: 'first done' }
      },
    }
    const second = {
      name: 'WriteB',
      isReadOnly: () => false,
      call: async () => {
        calls.push('second')
        return { output: 'second done' }
      },
    }

    const events = []
    for await (const event of runTools(
      [
        { id: 'toolu_1', name: 'WriteA', input: {} },
        { id: 'toolu_2', name: 'WriteB', input: {} },
      ],
      [first, second],
      { cwd: process.cwd(), signal: controller.signal },
      allowAll,
    )) {
      events.push(event)
    }

    assert.deepEqual(calls, ['first'])
    assert.equal(events.filter(e => e.type === 'tool_result').length, 1)
    assert.deepEqual(events.at(-1), { type: 'aborted', data: { reason: 'after first' } })
  })
})
