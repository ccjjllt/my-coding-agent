import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { runTools } from './tool-orchestration.mjs'

const allowAll = { check: async () => ({ allowed: true }) }

describe('tool orchestration', () => {
  it('rejects malformed tool-use block lists before orchestration', async () => {
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => ({ output: 'should not run' }),
    }

    await assert.rejects(async () => {
      for await (const _event of runTools(
        null,
        [tool],
        { cwd: process.cwd() },
        allowAll,
      )) {}
    }, /Tool use blocks must be an array/)
  })

  it('rejects unsafe tool-use ids and names before tool lookup or execution', async () => {
    let called = false
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => {
        called = true
        return { output: 'should not run' }
      },
    }

    await assert.rejects(async () => {
      for await (const _event of runTools(
        [{ id: 'bad/id', name: 'ReadOnly', input: {} }],
        [tool],
        { cwd: process.cwd() },
        allowAll,
      )) {}
    }, /Tool use block 0 id contains invalid characters/)
    assert.equal(called, false)

    await assert.rejects(async () => {
      for await (const _event of runTools(
        [{ id: 'toolu_1', name: 'bad/name', input: {} }],
        [tool],
        { cwd: process.cwd() },
        allowAll,
      )) {}
    }, /Tool use block 0 name contains invalid characters/)
    assert.equal(called, false)
  })

  it('rejects non-object tool inputs before permission checks', async () => {
    let permissionChecked = false
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => ({ output: 'should not run' }),
    }
    const permission = { check: async () => { permissionChecked = true; return { allowed: true } } }

    await assert.rejects(async () => {
      for await (const _event of runTools(
        [{ id: 'toolu_1', name: 'ReadOnly', input: [] }],
        [tool],
        { cwd: process.cwd() },
        permission,
      )) {}
    }, /Tool use block 0 input must be an object/)
    assert.equal(permissionChecked, false)
  })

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

  it('reports permission check failures as tool errors instead of crashing orchestration', async () => {
    const tool = {
      name: 'WriteA',
      isReadOnly: () => false,
      call: async () => ({ output: 'should not run' }),
    }
    const permission = { check: async () => { throw new Error('permission store unavailable') } }

    const events = []
    for await (const event of runTools(
      [{ id: 'toolu_1', name: 'WriteA', input: {} }],
      [tool],
      { cwd: process.cwd() },
      permission,
    )) {
      events.push(event)
    }

    const result = events.find(e => e.type === 'tool_result').data.message.content[0]
    assert.equal(result.tool_use_id, 'toolu_1')
    assert.equal(result.is_error, true)
    assert.match(result.content, /Permission check error: permission store unavailable/)
  })

  it('accepts string tool outputs as successful output for custom tool compatibility', async () => {
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => 'plain string output',
    }

    const events = []
    for await (const event of runTools(
      [{ id: 'toolu_1', name: 'ReadOnly', input: {} }],
      [tool],
      { cwd: process.cwd() },
      allowAll,
    )) {
      events.push(event)
    }

    const result = events.find(e => e.type === 'tool_result').data.message.content[0]
    assert.equal(result.content, 'plain string output')
    assert.equal(result.is_error, false)
  })

  it('bounds read-only tool concurrency while preserving result order', async () => {
    let running = 0
    let maxRunning = 0
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async (input) => {
        running += 1
        maxRunning = Math.max(maxRunning, running)
        await new Promise(resolve => setTimeout(resolve, input.delay))
        running -= 1
        return { output: input.label }
      },
    }

    const events = []
    for await (const event of runTools(
      [
        { id: 'toolu_1', name: 'ReadOnly', input: { label: 'first', delay: 20 } },
        { id: 'toolu_2', name: 'ReadOnly', input: { label: 'second', delay: 5 } },
        { id: 'toolu_3', name: 'ReadOnly', input: { label: 'third', delay: 1 } },
      ],
      [tool],
      { cwd: process.cwd(), maxConcurrentReadTools: 2 },
      allowAll,
    )) {
      events.push(event)
    }

    assert.equal(maxRunning, 2)
    assert.deepEqual(
      events.filter(e => e.type === 'tool_result').map(e => e.data.message.content[0].content),
      ['first', 'second', 'third'],
    )
  })
})
