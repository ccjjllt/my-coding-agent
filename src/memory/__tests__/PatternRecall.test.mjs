// 创新功能：跨会话代码模式自动复用（PatternRecall）测试。
import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import {
  extractPatterns,
  storePatterns,
  recallPatterns,
  buildPatternContext,
  capturePatternsFromWrite,
  patternRecallEnabled,
  PATTERN_CATEGORY,
  PATTERN_SOURCE,
} from '../PatternRecall.mjs'
import { getMemoryManager, closeMemoryManager } from '../sharedManager.mjs'

const SAMPLE_CODE_WITH_PATTERNS = `import { readFile } from 'fs/promises'
import { join } from 'path'
import { Config } from './config.js'

export async function loadSettings(path) {
  try {
    const raw = await readFile(join(path, 'settings.json'), 'utf-8')
    const parsed = JSON.parse(raw)
    return parsed
  } catch (err) {
    console.error('settings load failed', err)
    throw err
  }
}

export class Uploader {
  constructor(opts) {
    this.opts = opts
  }
  async upload(file) {
    return file
  }
}

app.post('/api/upload', (req, res) => {
  res.json({ ok: true })
})
`

describe('PatternRecall.extractPatterns', () => {
  it('extracts error-handling, import-block, class-skeleton, api-endpoint patterns', () => {
    const patterns = extractPatterns(SAMPLE_CODE_WITH_PATTERNS, '/work/uploader.js')
    const kinds = patterns.map(p => p.kind)
    assert.ok(kinds.includes('error-handling'), 'should find try/catch')
    assert.ok(kinds.includes('import-block'), 'should find import block')
    assert.ok(kinds.includes('class-skeleton'), 'should find class')
    assert.ok(kinds.includes('api-endpoint'), 'should find route')
    // 每个 pattern 带 snippet 与 filePath
    for (const p of patterns) {
      assert.ok(p.snippet && p.snippet.length > 0)
      assert.equal(p.filePath, '/work/uploader.js')
    }
  })

  it('extracts test-scaffold pattern from test code', () => {
    const test = `import { describe, it } from 'node:test'
describe('uploader', () => {
  it('uploads a file', () => {})
})
`
    const patterns = extractPatterns(test, 'uploader.test.mjs')
    assert.ok(patterns.some(p => p.kind === 'test-scaffold'))
  })

  it('returns empty for trivial content', () => {
    assert.deepEqual(extractPatterns(''), [])
    assert.deepEqual(extractPatterns('just a sentence'), [])
  })

  it('dedupes patterns of the same kind', () => {
    const code = `try { a() } catch (e) { throw e }
try { b() } catch (e) { throw e }
`
    const patterns = extractPatterns(code)
    assert.equal(patterns.filter(p => p.kind === 'error-handling').length, 1)
  })
})

describe('PatternRecall store + recall roundtrip (real MemoryManager)', () => {
  let dir
  let manager

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'pattern-recall-'))
    manager = getMemoryManager(join(dir, '.chovy', 'memory'))
  })

  after(() => {
    try { closeMemoryManager(join(dir, '.chovy', 'memory')) } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  })

  it('stores extracted patterns and recalls them by task query', async () => {
    const patterns = extractPatterns(SAMPLE_CODE_WITH_PATTERNS, '/work/uploader.js')
    const n = await storePatterns(manager, patterns, dir)
    assert.ok(n >= 1, 'should store at least one pattern')

    // 召回：用相关任务描述
    const recalled = await recallPatterns(manager, 'add error handling to upload', dir, { limit: 5 })
    assert.ok(recalled.length >= 1, 'should recall at least one pattern')
    // 召回结果带 source 标签
    assert.ok(recalled.every(r => r.source === PATTERN_SOURCE || r.source == null))
    assert.ok(recalled.every(r => r.category === PATTERN_CATEGORY))
  })

  it('capturePatternsFromWrite end-to-end: write code -> patterns stored', async () => {
    const n = await capturePatternsFromWrite(SAMPLE_CODE_WITH_PATTERNS, '/work/uploader.js', dir)
    assert.ok(n >= 1, 'should capture patterns from a write')
  })

  it('buildPatternContext returns a formatted injection block when patterns exist', async () => {
    await capturePatternsFromWrite(SAMPLE_CODE_WITH_PATTERNS, '/work/uploader.js', dir)
    const block = await buildPatternContext('implement uploader error handling', dir, { limit: 3 })
    assert.ok(block.includes('Reusable code patterns'), 'should have a header')
    assert.ok(block.includes('Pattern'), 'should list patterns')
  })

  it('buildPatternContext returns empty when CHOVY_PATTERN_RECALL=0', async () => {
    const prev = process.env.CHOVY_PATTERN_RECALL
    process.env.CHOVY_PATTERN_RECALL = '0'
    try {
      const block = await buildPatternContext('anything', dir)
      assert.equal(block, '')
      assert.equal(patternRecallEnabled(), false)
    } finally {
      if (prev === undefined) delete process.env.CHOVY_PATTERN_RECALL
      else process.env.CHOVY_PATTERN_RECALL = prev
    }
  })

  it('recallPatterns returns [] for empty/short task', async () => {
    assert.deepEqual(await recallPatterns(manager, '', dir), [])
  })
})

describe('PatternRecallTool', () => {
  let dir

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'pattern-tool-'))
  })

  after(() => {
    try { closeMemoryManager(join(dir, '.chovy', 'memory')) } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  })

  it('returns a no-patterns message when no patterns stored', async () => {
    const { PatternRecallTool } = await import('../../tools/PatternRecallTool.mjs')
    const res = await PatternRecallTool.call({ task: 'build a thing' }, { cwd: dir })
    assert.ok(res.output.includes('No reusable code patterns') || res.output.includes('Found'))
  })

  it('returns patterns after they are stored', async () => {
    const { PatternRecallTool } = await import('../../tools/PatternRecallTool.mjs')
    await capturePatternsFromWrite(SAMPLE_CODE_WITH_PATTERNS, '/work/uploader.js', dir)
    const res = await PatternRecallTool.call({ task: 'add error handling' }, { cwd: dir })
    assert.ok(res.output.includes('Found') || res.output.includes('Pattern'), 'should find patterns: ' + res.output)
    assert.ok(res.metadata && res.metadata.count >= 1)
  })

  it('reports disabled state under CHOVY_PATTERN_RECALL=0', async () => {
    const { PatternRecallTool } = await import('../../tools/PatternRecallTool.mjs')
    const prev = process.env.CHOVY_PATTERN_RECALL
    process.env.CHOVY_PATTERN_RECALL = '0'
    try {
      const res = await PatternRecallTool.call({ task: 'x' }, { cwd: dir })
      assert.ok(res.output.includes('disabled'))
    } finally {
      if (prev === undefined) delete process.env.CHOVY_PATTERN_RECALL
      else process.env.CHOVY_PATTERN_RECALL = prev
    }
  })
})
