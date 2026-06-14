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

  it('C3: precipitates via deterministic fallback without an llm client', async () => {
    // C3 修复：无 LLM 时不再 no-op（否则 compactSummary 无界增长），
    // 而是用确定性兜底（正则抽章节/关键行）写出 precipitated-*.md。
    const out = await precipitateToMemory({
      compactSummary: longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500),
      memDir: dir,
      llm: null,
    })
    assert.equal(out.precipitated, true, 'should precipitate even without LLM')
    assert.equal(out.deterministic, true, 'should use deterministic path')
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

    // 验证写入了 precipitated-*.md（取最新一个，避免与其他测试的确定性文件混淆）
    const files = readdirSync(dir).filter(f => f.startsWith('precipitated-') && f.endsWith('.md'))
    assert.ok(files.length >= 1, 'a precipitated memory file must be written')
    const latest = files.sort().pop()
    const text = readFileSync(join(dir, latest), 'utf-8')
    assert.match(text, /type: knowledge/)
    assert.match(text, /always run tests before commit/)
    assert.match(text, /QueryEngine is the main loop/)
  })

  it('C3: degrades to deterministic fallback when llm throws', async () => {
    // C3：LLM 抛错时不再原样返回 summary，而是走确定性兜底。
    // longSummary 含 "framework/modules/multi-agent" 等关键词，确定性兜底
    // 能抽出事实 → precipitated=true（即使 LLM 失败，沉淀仍生效）。
    const original = longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500)
    const out = await precipitateToMemory({
      compactSummary: original,
      memDir: dir,
      llm: { generateJson: async () => { throw new Error('network') } },
    })
    assert.equal(out.precipitated, true, 'deterministic fallback should precipitate on LLM failure')
    assert.equal(out.deterministic, true)
    assert.ok(out.added > 0, 'should extract some facts via deterministic path')
    assert.ok(out.newSummary.length < original.length, 'summary must be slimmer')
  })

  it('C3: degrades to deterministic fallback when llm returns non-json', async () => {
    const original = longSummary(PRECIPITATE_THRESHOLD_TOKENS + 500)
    const out = await precipitateToMemory({
      compactSummary: original,
      memDir: dir,
      llm: { generateJson: async () => null },
    })
    assert.equal(out.precipitated, true, 'deterministic fallback should precipitate on null LLM output')
    assert.equal(out.deterministic, true)
    assert.ok(out.newSummary.length < original.length, 'summary must be slimmer')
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
