// Phase 4 修复验证：FTS5 AFTER UPDATE 触发器限定列 + partialCompact 保 content 形状。
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../../memory/MemoryStore.mjs'
import { partialCompact } from '../compactEngine.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('P2-M2: FTS AFTER UPDATE trigger only fires on content change', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'fts-trigger-'))
    store = new MemoryStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
  })

  it('recordAccess (access_count update) does not corrupt or lose FTS searchability', () => {
    const id = store.create({
      category: 'fact',
      content: 'Original content for trigger test',
      projectHash: null,
      sessionId: 's1',
    })

    // 多次 recordAccess（只改 access_count / last_accessed），不应触发 FTS 重建。
    store.recordAccess(id)
    store.recordAccess(id)
    store.recordAccess(id)

    // 内容未变，FTS 仍应能搜到（若触发器错误删了 FTS 行会搜不到）。
    const results = store.ftsSearch('Original')
    assert.ok(results.length >= 1, 'FTS should still find the memory after access_count-only updates')
    assert.equal(results[0].content, 'Original content for trigger test')

    // access_count 确实递增了（_mapRow 映射为 camelCase accessCount）。
    const row = store.get(id)
    assert.ok(row.accessCount >= 3, 'access_count should have incremented')
  })

  it('changing content re-indexes the new content', () => {
    const id = store.create({
      category: 'fact',
      content: 'before-change-unique-token',
      projectHash: null,
      sessionId: 's2',
    })
    assert.ok(store.ftsSearch('before-change-unique-token').length >= 1)

    // 改内容（通过直接 SQL UPDATE，触发 FTS 重建）。
    store.db.prepare('UPDATE memories SET content = ? WHERE id = ?').run('after-change-unique-token', id)

    // 旧 token 不再可搜，新 token 可搜。
    assert.equal(store.ftsSearch('before-change-unique-token').length, 0)
    assert.ok(store.ftsSearch('after-change-unique-token').length >= 1)
  })
})

describe('P2-T1: partialCompact preserves non-string tool_result content shape', () => {
  it('keeps array-form content blocks (image/document) intact', () => {
    const longText = 'x'.repeat(60_000) // 远超 maxResultTokens
    const messages = [
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tu_1',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'abc' } },
              { type: 'text', text: 'attached screenshot' },
            ],
          },
          {
            type: 'tool_result',
            tool_use_id: 'tu_2',
            content: longText, // 字符串态，应被截断
          },
        ],
      },
    ]

    const result = partialCompact(messages, 10_000)
    const blocks = result[0].content

    // 数组态的 tool_result 应原样保留（仍是数组，含 image 块）。
    const arrayBlock = blocks.find(b => b.tool_use_id === 'tu_1')
    assert.ok(Array.isArray(arrayBlock.content), 'array-form content should be preserved as array')
    assert.equal(arrayBlock.content[0].type, 'image', 'image block should be intact')
    assert.equal(arrayBlock.content[1].text, 'attached screenshot')

    // 字符串态的 tool_result 应被截断（含 truncated 标记）。
    const stringBlock = blocks.find(b => b.tool_use_id === 'tu_2')
    assert.equal(typeof stringBlock.content, 'string')
    assert.ok(stringBlock.content.includes('[...truncated'), 'long string content should be truncated')
  })

  it('does not truncate tool_results under the budget', () => {
    const messages = [
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu_1', content: 'short result' },
        ],
      },
    ]
    const result = partialCompact(messages, 10_000)
    assert.equal(result[0].content[0].content, 'short result')
  })
})
