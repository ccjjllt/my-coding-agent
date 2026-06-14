import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import {
  shouldPrecipitate,
  precipitateToMemory,
  PRECIPITATE_THRESHOLD_TOKENS,
} from './hierarchicalCompact.mjs'

// 构造一段足够长的摘要（超过阈值），用重复文本撑到 token 数
function longSummary(targetTokens) {
  // 粗略 4 chars ≈ 1 token
  const targetChars = targetTokens * 4
  const unit = 'The user is building a multi-agent coding framework using Node.js and ESM modules. '
  let s = ''
  while (s.length < targetChars) s += unit
  return s
}

describe('shouldPrecipitate', () => {
  it('returns false for empty/short summaries', () => {
    assert.equal(shouldPrecipitate(''), false)
    assert.equal(shouldPrecipitate(null), false)
    assert.equal(shouldPrecipitate('short summary'), false)
  })

  it('returns true once the summary crosses the threshold', () => {
    const big = longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500)
    assert.equal(shouldPrecipitate(big), true)
  })

  it('respects a custom threshold', () => {
    // 'ten chars' ~ 2-3 tokens
    assert.equal(shouldPrecipitate('ten chars', 2), true)
    assert.equal(shouldPrecipitate('ten chars', 50), false)
  })
})

describe('precipitateToMemory', () => {
  let dir
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'hiercompact-'))
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('is a no-op when the summary is below threshold', async () => {
    const out = await precipitateToMemory({
      compactSummary: 'short',
      memDir: dir,
      llm: { generateJson: async () => { throw new Error('should not be called') } },
    })
    assert.equal(out.precipitated, false)
    assert.equal(out.added, 0)
    assert.equal(out.newSummary, 'short')
  })

  it('is a no-op without an llm client', async () => {
    const out = await precipitateToMemory({
      compactSummary: longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500),
      memDir: dir,
      llm: null,
    })
    assert.equal(out.precipitated, false)
    assert.match(out.error || '', /no llm client/)
  })

  it('distills facts to MEMORY.md and slims the summary', async () => {
    const llm = {
      generateJson: async () => ({
        rules: ['always run tests before commit'],
        decisions: ['chose ESM over CJS'],
        facts: ['QueryEngine is the main loop'],
        remaining: 'recent context: working on compact',
      }),
    }
    const out = await precipitateToMemory({
      compactSummary: longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500),
      memDir: dir,
      llm,
      projectName: 'test-project',
    })
    assert.equal(out.precipitated, true)
    assert.equal(out.added, 3)
    assert.equal(out.newSummary, 'recent context: working on compact')
    assert.ok(out.facts)

    // 验证写入了 precipitated-*.md
    const files = readdirSync(dir).filter(f => f.startsWith('precipitated-') && f.endsWith('.md'))
    assert.ok(files.length >= 1, 'a precipitated memory file must be written')
    const text = readFileSync(join(dir, files[0]), 'utf-8')
    assert.match(text, /type: knowledge/)
    assert.match(text, /source: hierarchical-compact/)
    assert.match(text, /always run tests before commit/)
    assert.match(text, /QueryEngine is the main loop/)
  })

  it('degrades gracefully when llm throws', async () => {
    const original = longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500)
    const out = await precipitateToMemory({
      compactSummary: original,
      memDir: dir,
      llm: { generateJson: async () => { throw new Error('network') } },
    })
    assert.equal(out.precipitated, false)
    assert.equal(out.newSummary, original, 'summary must be preserved on failure')
    assert.match(out.error || '', /network/)
  })

  it('degrades gracefully when llm returns non-json', async () => {
    const original = longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500)
    const out = await precipitateToMemory({
      compactSummary: original,
      memDir: dir,
      llm: { generateJson: async () => null },
    })
    assert.equal(out.precipitated, false)
    assert.equal(out.newSummary, original)
  })

  it('falls back to truncation when remaining is empty', async () => {
    const llm = {
      generateJson: async () => ({
        rules: ['r1'], decisions: [], facts: [],
        remaining: '',  // 空 → 应回退到截断
      }),
    }
    const out = await precipitateToMemory({
      compactSummary: longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500),
      memDir: dir,
      llm,
    })
    assert.equal(out.precipitated, true)
    assert.ok(out.newSummary.length > 0)
    assert.ok(out.newSummary.length < longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500).length, 'must be slimmer')
  })
})
