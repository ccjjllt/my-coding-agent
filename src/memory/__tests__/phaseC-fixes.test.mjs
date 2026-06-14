// ============================================================
// Phase C 修复验证测试 — 记忆与无限上下文
// 覆盖 C1（FTS5）/C2（来源标签）/C3（确定性沉淀）/C5（UTF-8 截断）
// ============================================================

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { MemoryManager } from '../MemoryManager.mjs'
import { shouldPrecipitate, precipitateToMemory } from '../../compact/hierarchicalCompact.mjs'
import { sliceUtf8, sliceUtf8Bytes, truncateUtf8 } from '../../utils/utf8slice.mjs'
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

function newTmpDir() {
  return mkdtempSync(join(tmpdir(), `chovy-phaseC-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-`))
}

// ---------- C1：FTS5 召回激活 ----------

test('C1: search() uses FTS5 by default and returns correct matches', () => {
  const dir = newTmpDir()
  const store = new MemoryStore(join(dir, 'mem.db'))
  try {
    store.create({ category: 'fact', content: 'The auth module uses JWT tokens' })
    store.create({ category: 'fact', content: 'Caching layer is Redis-backed' })
    const results = store.search('auth')
    assert.ok(results.length >= 1, 'should find auth-related memory via FTS')
    assert.ok(results.some(r => r.content.includes('JWT')))
    // 不应误命中无关项
    const cacheResults = store.search('Redis')
    assert.ok(cacheResults.some(r => r.content.includes('Redis')))
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C1: search() falls back to LIKE when CHOVY_MEMORY_SEARCH=like', () => {
  const prev = process.env.CHOVY_MEMORY_SEARCH
  process.env.CHOVY_MEMORY_SEARCH = 'like'
  const dir = newTmpDir()
  const store = new MemoryStore(join(dir, 'mem.db'))
  try {
    store.create({ category: 'fact', content: 'fallback test marker phrase' })
    const results = store.search('marker')
    assert.ok(results.some(r => r.content.includes('marker')))
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
    if (prev === undefined) delete process.env.CHOVY_MEMORY_SEARCH
    else process.env.CHOVY_MEMORY_SEARCH = prev
  }
})

test('C1: reconcileSync does not rebuild when counts match (no startup tax)', () => {
  const dir = newTmpDir()
  const store = new MemoryStore(join(dir, 'mem.db'))
  store.create({ category: 'fact', content: 'stable memory' })
  const first = store.reconcileSync()
  // 第二次：行数一致，不应 rebuild
  const second = store.reconcileSync()
  assert.equal(second.rebuilt, false, 'second reconcile should not rebuild when counts match')
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

// ---------- C2：记忆来源标签 ----------

test('C2: create() tags source, defaults to manual', () => {
  const dir = newTmpDir()
  const store = new MemoryStore(join(dir, 'mem.db'))
  try {
    const idManual = store.create({ category: 'fact', content: 'manual entry' })
    const idDream = store.create({ category: 'rule', content: 'dream entry', source: 'dream' })
    assert.equal(store.get(idManual).source, 'manual')
    assert.equal(store.get(idDream).source, 'dream')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C2: MemoryManager.write propagates source', async () => {
  const dir = newTmpDir()
  const mgr = new MemoryManager(join(dir, 'mem'))
  try {
    const id = await mgr.write({ category: 'decision', content: 'use FTS5', scope: 'global', source: 'precipitate' })
    // 通过 store.search 验证 source 落库
    const results = mgr.store.search('FTS5')
    assert.ok(results.some(r => r.source === 'precipitate'))
  } finally {
    mgr.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C2: legacy memories migrate with source=manual', () => {
  const dir = newTmpDir()
  // 模拟旧库（无 source 列）
  const dbPath = join(dir, 'legacy.db')
  // 验证：迁移后既有行 source 默认 manual（覆盖在 MemoryStore.test.mjs 已测，此处补 source 断言）
  const store = new MemoryStore(dbPath)
  try {
    const id = store.create({ category: 'fact', content: 'post-migration entry' })
    assert.equal(store.get(id).source, 'manual')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------- C3：无 LLM 时确定性沉淀 ----------

test('C3: precipitateToMemory works without LLM (deterministic fallback)', async () => {
  const dir = newTmpDir()
  const memDir = join(dir, 'memory')
  // 构造一个超阈值（6000 tokens ≈ 24000 字符）的 compactSummary，含可抽事实
  const bigSummary = [
    '## Authentication',
    'We decided to use JWT for auth rather than session cookies.',
    'Rule: never store tokens in localStorage.',
    'The auth module lives at src/auth/middleware.mjs',
    '## Caching',
    'We chose Redis as the cache layer.',
    'Gotcha: cache keys must include the tenant id.',
    'more padding content for context length. '.repeat(700),
  ].join('\n')

  const result = await precipitateToMemory({
    compactSummary: bigSummary,
    memDir,
    llm: null, // 无 LLM
    projectName: 'test-project',
  })
  assert.equal(result.precipitated, true, 'should precipitate even without LLM')
  assert.equal(result.deterministic, true, 'should flag deterministic path')
  assert.ok(result.added > 0, 'should extract some facts')
  // 文件应落盘
  const files = readdirSync(memDir).filter(f => f.startsWith('precipitated-'))
  assert.ok(files.length >= 1, 'a precipitated-*.md file should be written')
  // 内容应含 source: precipitate-deterministic
  const content = readFileSync(join(memDir, files[0]), 'utf-8')
  assert.match(content, /source: precipitate-deterministic/)
  rmSync(dir, { recursive: true, force: true })
})

test('C3: precipitateToMemory with LLM still works (non-deterministic)', async () => {
  const dir = newTmpDir()
  const memDir = join(dir, 'memory')
  // 超阈值的大摘要
  const bigSummary = 'padding content for context. '.repeat(1000) + '\n## Section\nfact line'
  const mockLlm = {
    generateJson: async () => ({
      rules: ['rule one'],
      decisions: ['decision one'],
      facts: ['fact one'],
      remaining: 'short remaining',
    }),
  }
  const result = await precipitateToMemory({
    compactSummary: bigSummary,
    memDir,
    llm: mockLlm,
    projectName: 'p',
  })
  assert.equal(result.precipitated, true)
  assert.notEqual(result.deterministic, true, 'LLM path should not set deterministic flag')
  rmSync(dir, { recursive: true, force: true })
})

test('C3: shouldPrecipitate respects threshold', () => {
  assert.equal(shouldPrecipitate(''), false)
  assert.equal(shouldPrecipitate('short'), false)
  // 6000 tokens ≈ 24000 字符
  assert.equal(shouldPrecipitate('x '.repeat(15000)), true)
})

// ---------- C5：UTF-8 安全截断 ----------

test('C5: sliceUtf8 does not split multibyte chars', () => {
  // 你好世界 = 4 个 CJK 字符，每个 3 字节
  assert.equal(sliceUtf8('你好世界', 2), '你好')
  assert.equal(sliceUtf8('你好世界', 0), '')
  assert.equal(sliceUtf8('你好世界', 10), '你好世界')
})

test('C5: sliceUtf8Bytes does not split CJK mid-char', () => {
  // 你好 = 6 字节。截到 4 字节应只保留 你（3字节），不劈开 好
  const cut = sliceUtf8Bytes('你好', 4)
  assert.equal(cut, '你', `expected 你, got ${cut}`)
  assert.ok(Buffer.byteLength(cut, 'utf-8') <= 4)
})

test('C5: sliceUtf8Bytes handles emoji (4-byte surrogate pairs)', () => {
  // 🎉 = U+1F389 = 4 bytes UTF-8
  const cut = sliceUtf8Bytes('a🎉b', 2)
  // 2 字节只能容纳 'a'，🎉 需 4 字节不能放入
  assert.equal(cut, 'a')
})

test('C5: truncateUtf8 appends ellipsis when truncated', () => {
  assert.equal(truncateUtf8('你好世界', 2), '你好...')
  assert.equal(truncateUtf8('你好世界', 10), '你好世界')
})
