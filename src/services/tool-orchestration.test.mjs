import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { runTools } from './tool-orchestration.mjs'

const allowAll = { check: async () => ({ allowed: true }) }
const tempDirs = []

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'chovy-tool-results-'))
  tempDirs.push(dir)
  return dir
}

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

  it('times out a hanging tool and aborts its per-tool signal', async () => {
    let signalAborted = false
    let abortReason = ''
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async (_input, context) => new Promise(() => {
        context.signal.addEventListener('abort', () => {
          signalAborted = true
          abortReason = context.signal.reason?.message || String(context.signal.reason || '')
        }, { once: true })
      }),
    }

    const events = []
    for await (const event of runTools(
      [{ id: 'toolu_timeout', name: 'ReadOnly', input: {} }],
      [tool],
      { cwd: process.cwd(), toolTimeoutMs: 10 },
      allowAll,
    )) {
      events.push(event)
    }

    const result = events.find(e => e.type === 'tool_result').data
    const block = result.message.content[0]
    assert.equal(block.tool_use_id, 'toolu_timeout')
    assert.equal(block.is_error, true)
    assert.match(block.content, /Tool execution timed out after 10ms: ReadOnly/)
    assert.equal(result.metadata.timedOut, true)
    assert.equal(result.metadata.timeoutMs, 10)
    assert.equal(signalAborted, true)
    assert.match(abortReason, /timed out after 10ms/)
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

  it('truncates aggregate read-only tool results while preserving every result id', async () => {
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async (input) => ({ output: input.value }),
    }

    const events = []
    for await (const event of runTools(
      [
        { id: 'toolu_1', name: 'ReadOnly', input: { value: 'a'.repeat(20) } },
        { id: 'toolu_2', name: 'ReadOnly', input: { value: 'b'.repeat(20) } },
        { id: 'toolu_3', name: 'ReadOnly', input: { value: 'c'.repeat(20) } },
      ],
      [tool],
      { cwd: process.cwd(), maxToolResultBatchChars: 45 },
      allowAll,
    )) {
      events.push(event)
    }

    const results = events.filter(e => e.type === 'tool_result').map(e => e.data)
    assert.deepEqual(results.map(r => r.message.content[0].tool_use_id), ['toolu_1', 'toolu_2', 'toolu_3'])
    assert.equal(results[0].message.content[0].content, 'a'.repeat(20))
    assert.equal(results[1].message.content[0].content, 'b'.repeat(20))
    assert.match(results[2].message.content[0].content, /Tool result omitted by batch budget/)
    assert.equal(results[2].metadata.truncatedByBatchBudget, true)
    assert.equal(results[2].metadata.originalChars, 20)
  })

  it('stress-bounds many parallel read-only results near the aggregate budget', async () => {
    let running = 0
    let maxRunning = 0
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async (input) => {
        running += 1
        maxRunning = Math.max(maxRunning, running)
        await new Promise(resolve => setTimeout(resolve, 1))
        running -= 1
        return { output: `${input.index}:` + 'x'.repeat(1800) }
      },
    }
    const calls = Array.from({ length: 100 }, (_, index) => ({
      id: `toolu_${index}`,
      name: 'ReadOnly',
      input: { index },
    }))

    const events = []
    for await (const event of runTools(
      calls,
      [tool],
      { cwd: process.cwd(), maxConcurrentReadTools: 32, maxToolResultBatchChars: 20000 },
      allowAll,
    )) {
      events.push(event)
    }

    const results = events.filter(e => e.type === 'tool_result').map(e => e.data)
    assert.equal(maxRunning, 32)
    assert.equal(results.length, 100)
    assert.deepEqual(
      results.map(r => r.message.content[0].tool_use_id),
      calls.map(call => call.id),
    )
    assert.match(results.at(-1).message.content[0].content, /Tool result omitted by batch budget/)
    assert.ok(results.filter(r => r.metadata?.truncatedByBatchBudget).length > 80)
  })

  it('applies the aggregate tool result budget across serial tools', async () => {
    const writeA = {
      name: 'WriteA',
      isReadOnly: () => false,
      call: async () => ({ output: 'x'.repeat(35) }),
    }
    const writeB = {
      name: 'WriteB',
      isReadOnly: () => false,
      call: async () => ({ output: 'y'.repeat(35) }),
    }

    const events = []
    for await (const event of runTools(
      [
        { id: 'toolu_1', name: 'WriteA', input: {} },
        { id: 'toolu_2', name: 'WriteB', input: {} },
      ],
      [writeA, writeB],
      { cwd: process.cwd(), maxToolResultBatchChars: 50 },
      allowAll,
    )) {
      events.push(event)
    }

    const results = events.filter(e => e.type === 'tool_result').map(e => e.data)
    assert.deepEqual(results.map(r => r.message.content[0].tool_use_id), ['toolu_1', 'toolu_2'])
    assert.equal(results[0].message.content[0].content, 'x'.repeat(35))
    assert.match(results[1].message.content[0].content, /Tool result omitted by batch budget/)
    assert.equal(results[1].metadata.truncatedByBatchBudget, true)
    assert.equal(results[1].metadata.batchBudgetChars, 50)
  })

  it('persists oversized tool results and replaces transcript content with a bounded preview', async () => {
    const cwd = makeTempDir()
    const fullOutput = '0123456789'.repeat(12)
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => ({ output: fullOutput }),
    }

    const events = []
    for await (const event of runTools(
      [{ id: 'toolu:large-1', name: 'ReadOnly', input: {} }],
      [tool],
      {
        cwd,
        sessionId: 'session:unsafe/id',
        maxToolResultPersistChars: 30,
        toolResultPreviewChars: 12,
        maxToolResultBatchChars: 500,
      },
      allowAll,
    )) {
      events.push(event)
    }

    const result = events.find(e => e.type === 'tool_result').data
    const block = result.message.content[0]
    assert.equal(block.tool_use_id, 'toolu:large-1')
    assert.match(block.content, /Large tool result persisted/)
    assert.match(block.content, /Preview:\n012345678901/)
    assert.doesNotMatch(block.content, new RegExp(fullOutput))
    assert.equal(result.metadata.persistedToolResult, true)
    assert.equal(result.metadata.originalChars, fullOutput.length)
    assert.match(result.metadata.displayPath, /^\.chovy\/memory\/sessions\/session-unsafe-id-[a-f0-9]{8}\/tool-results\/ReadOnly-/)
    assert.equal(readFileSync(result.metadata.filePath, 'utf-8'), fullOutput)
  })

  it('reuses manifest replacement records for stable repeated tool results', async () => {
    const cwd = makeTempDir()
    const fullOutput = 'abcdef'.repeat(20)
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => ({ output: fullOutput }),
    }

    const firstEvents = []
    for await (const event of runTools(
      [{ id: 'toolu_same', name: 'ReadOnly', input: {} }],
      [tool],
      {
        cwd,
        sessionId: 'ses-stable',
        maxToolResultPersistChars: 30,
        toolResultPreviewChars: 20,
        maxToolResultBatchChars: 500,
      },
      allowAll,
    )) {
      firstEvents.push(event)
    }

    const first = firstEvents.find(e => e.type === 'tool_result').data
    const firstContent = first.message.content[0].content
    assert.match(firstContent, /Preview:\nabcdefabcdefabcdefab/)
    assert.equal(first.metadata.reusedToolResultReplacement, false)

    const secondEvents = []
    for await (const event of runTools(
      [{ id: 'toolu_same', name: 'ReadOnly', input: {} }],
      [tool],
      {
        cwd,
        sessionId: 'ses-stable',
        maxToolResultPersistChars: 30,
        toolResultPreviewChars: 5,
        maxToolResultBatchChars: 500,
      },
      allowAll,
    )) {
      secondEvents.push(event)
    }

    const second = secondEvents.find(e => e.type === 'tool_result').data
    assert.equal(second.message.content[0].content, firstContent)
    assert.equal(second.metadata.reusedToolResultReplacement, true)

    const manifest = JSON.parse(readFileSync(second.metadata.manifestPath, 'utf-8'))
    assert.equal(manifest.version, 1)
    assert.equal(manifest.records.length, 1)
    assert.equal(manifest.records[0].toolUseId, 'toolu_same')
    assert.equal(manifest.records[0].replacement, firstContent)
    assert.equal(manifest.records[0].originalChars, fullOutput.length)
  })

  it('can disable large tool result persistence and still relies on the batch budget', async () => {
    const cwd = makeTempDir()
    const fullOutput = 'z'.repeat(80)
    const tool = {
      name: 'ReadOnly',
      isReadOnly: () => true,
      call: async () => ({ output: fullOutput }),
    }

    const events = []
    for await (const event of runTools(
      [{ id: 'toolu_1', name: 'ReadOnly', input: {} }],
      [tool],
      {
        cwd,
        sessionId: 'ses-no-persist',
        persistLargeToolResults: false,
        maxToolResultPersistChars: 10,
        maxToolResultBatchChars: 40,
      },
      allowAll,
    )) {
      events.push(event)
    }

    const result = events.find(e => e.type === 'tool_result').data
    assert.equal(result.metadata?.persistedToolResult, undefined)
    assert.match(result.message.content[0].content, /Tool result omitted by batch budget|Tool result truncated by batch budget/)
    assert.equal(existsSync(join(cwd, '.chovy', 'memory', 'sessions', 'ses-no-persist', 'tool-results')), false)
  })
})
