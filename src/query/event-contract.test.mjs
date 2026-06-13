import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'fs/promises'

import {
  ENGINE_EVENT_CONTRACT,
  TOOL_EVENT_CONTRACT,
  getEventTypes,
  validateRuntimeEvent,
} from './event-contract.mjs'

async function yieldedTypes(filePath) {
  const source = await readFile(filePath, 'utf-8')
  return [...source.matchAll(/yield\s+\{\s*type:\s*['"]([^'"]+)['"]/g)]
    .map(match => match[1])
    .sort()
}

describe('runtime event contract', () => {
  it('covers every literal event yielded by QueryEngine', async () => {
    const engineYielded = await yieldedTypes(new URL('./QueryEngine.mjs', import.meta.url))
    const queryYielded = await yieldedTypes(new URL('./query.mjs', import.meta.url))
    const publicForwarded = queryYielded.filter(type => ENGINE_EVENT_CONTRACT[type])
    assert.deepEqual([...new Set([...engineYielded, ...publicForwarded])].sort(), getEventTypes(ENGINE_EVENT_CONTRACT))
  })

  it('covers every literal event yielded by tool orchestration', async () => {
    const yielded = await yieldedTypes(new URL('../services/tool-orchestration.mjs', import.meta.url))
    assert.deepEqual([...new Set(yielded)], getEventTypes(TOOL_EVENT_CONTRACT))
  })

  it('validates representative engine and tool events', () => {
    const samples = [
      [{ type: 'text_delta', data: { text: 'hello' } }, ENGINE_EVENT_CONTRACT],
      [{ type: 'tool_use_start', data: { id: 'toolu_1', name: 'FileRead' } }, ENGINE_EVENT_CONTRACT],
      [{ type: 'tools_start', data: { count: 2 } }, ENGINE_EVENT_CONTRACT],
      [{ type: 'tool_result', data: { name: 'FileRead', result: { role: 'user', content: [] } } }, ENGINE_EVENT_CONTRACT],
      [{ type: 'aborted', data: { reason: 'user_abort' } }, ENGINE_EVENT_CONTRACT],
      [{ type: 'batch_start', data: { count: 2, concurrent: true } }, TOOL_EVENT_CONTRACT],
      [{ type: 'tool_start', data: { id: 'toolu_1', name: 'Bash' } }, TOOL_EVENT_CONTRACT],
    ]

    for (const [sample, contract] of samples) {
      assert.deepEqual(validateRuntimeEvent(sample, contract), { ok: true, errors: [] })
    }
  })

  it('rejects unknown events and missing required fields', () => {
    assert.equal(validateRuntimeEvent({ type: 'unknown', data: {} }).ok, false)

    const missingField = validateRuntimeEvent({ type: 'tool_use_start', data: { name: 'FileRead' } })
    assert.equal(missingField.ok, false)
    assert.ok(missingField.errors.includes('missing data field: id'))
  })
})
