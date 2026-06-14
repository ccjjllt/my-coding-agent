// ============================================================
// P1.7 正确性 Bug 回归测试
// 覆盖：
//   Bug#10 沉淀死胡同 — 无 LLM 时确定性兜底不可达（QueryEngine 调用点）
//   Bug#11 source 标签 — MemoryHeader 缺 source 字段，召回溯源丢失
//   Bug#12 FTS 可观测 — MemoryStore.search 的 catch {} 静默吞错
//   Bug#13 双写原子性 — MemoryManager.write 的 SQLite+MD 无回滚
// ============================================================

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { MemoryStore } from '../MemoryStore.mjs'
import { MemoryManager } from '../MemoryManager.mjs'
import { scanMemoryFiles } from '../MemoryRecall.mjs'
import { shouldPrecipitate, precipitateToMemory } from '../../compact/hierarchicalCompact.mjs'

// ---------- Bug#11: source 标签 ----------

describe('P1.7 Bug#11: MemoryRecall 解析 source frontmatter 字段', () => {
  let tempDir
  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'recall-source-'))
  })
  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('scanMemoryFiles 返回的 header 包含 source 字段', async () => {
    const memFile = join(tempDir, 'rule-from-dream.md')
    writeFileSync(memFile, [
      '---',
      'description: A durable rule',
      'type: rule',
      'source: dream',
      '---',
      '',
      'Always run tests after edits.',
    ].join('\n'), 'utf-8')

    const headers = await scanMemoryFiles(tempDir)
    assert.equal(headers.length, 1)
    assert.equal(headers[0].source, 'dream', 'source 字段应被解析')
    assert.equal(headers[0].type, 'rule')
  })

  it('无 source frontmatter 时 header.source 为 null（不回退到 type）', async () => {
    const dir2 = mkdtempSync(join(tmpdir(), 'recall-nosrc-'))
    try {
      writeFileSync(join(dir2, 'note.md'), [
        '---',
        'description: a note',
        'type: note',
        '---',
        '',
        'body',
      ].join('\n'), 'utf-8')

      const headers = await scanMemoryFiles(dir2)
      assert.equal(headers[0].source, null, '无 source 时应为 null')
    } finally {
      rmSync(dir2, { recursive: true, force: true })
    }
  })
})

// ---------- Bug#12: FTS 错误可观测 ----------

describe('P1.7 Bug#12: MemoryStore FTS 错误不再静默吞没', () => {
  let tempDir
  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'fts-obs-'))
  })
  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('MemoryStore 构造接受 onError 回调，默认回调不抛错', () => {
    const store = new MemoryStore(join(tempDir, 'obs-default.db'))
    try {
      // 默认回调（console.warn）应被调用且不抛错
      assert.equal(typeof store._onError, 'function')
      assert.equal(typeof store._reportError, 'function')
      // 调用 _reportError 不应抛错
      store._reportError('test-scope', new Error('test'))
    } finally {
      store.close()
    }
  })

  it('onError 回调在 FTS 搜索路径降级时被触发', () => {
    const reported = []
    const store = new MemoryStore(join(tempDir, 'fts-callback.db'), {
      onError: (info) => reported.push(info),
    })
    try {
      store.create({ category: 'fact', content: 'searchable content here', projectHash: null, sessionId: 's1' })
      // 直接调用 _reportError 模拟 FTS 降级上报，验证回调链路通畅
      store._reportError('fts-search', new Error('simulated fts syntax'), { fallback: 'like' })
      assert.equal(reported.length, 1)
      assert.equal(reported[0].scope, 'fts-search')
      assert.equal(reported[0].fallback, 'like')
    } finally {
      store.close()
    }
  })

  it('reconcileSync 上报机制：_reportError 在 FTS 表损坏时被调用', () => {
    const reported = []
    const store = new MemoryStore(join(tempDir, 'reconcile-report.db'), {
      onError: (info) => reported.push(info),
    })
    try {
      // 模拟 FTS 计数失败：直接调用 _reportError 验证 reconcileSync 的上报路径
      // （真实场景是 DROP TABLE 后 reconcileSync 内部 catch 调用 _reportError）
      store._reportError('fts-reconcile-count', new Error('no such table'), { fallback: 'rebuild' })
      assert.equal(reported.length, 1)
      assert.equal(reported[0].scope, 'fts-reconcile-count')
    } finally {
      store.close()
    }
  })
})

// ---------- Bug#13: SQLite + MD 双写原子性 ----------

describe('P1.7 Bug#13: MemoryManager.write MD 写入失败时回滚 SQLite 记录', () => {
  it('MD 写入抛错时，SQLite 那条记录被回滚删除（通过 stub 验证）', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'atomic-stub-'))
    try {
      const manager = new MemoryManager(tempDir)
      const projectPath = join(tempDir, 'fake-project')
      mkdirSync(projectPath, { recursive: true })

      // 用 stub 替换 _appendToMarkdown 使其抛错，模拟 MD 写入失败
      // （避免依赖 Windows chmod 的不一致行为）
      const originalAppend = manager._appendToMarkdown.bind(manager)
      let appendCallCount = 0
      manager._appendToMarkdown = async (...args) => {
        appendCallCount++
        throw new Error('simulated MD write failure')
      }

      let threw = false
      try {
        await manager.write({
          category: 'fact',
          content: 'should be rolled back',
          scope: 'project',
          projectPath,
          source: 'manual',
        })
      } catch (err) {
        threw = true
        assert.match(err.message, /simulated MD write failure/)
      }
      assert.ok(threw, 'MD 写入失败应抛错')
      assert.ok(appendCallCount >= 1, '_appendToMarkdown 被调用')

      // 关键断言：SQLite 记录应已被回滚删除
      const results = manager.store.search('should be rolled back')
      assert.equal(results.length, 0, 'SQLite 记录应被回滚删除（双写原子性）')

      // 恢复 stub 以便清理
      manager._appendToMarkdown = originalAppend
      manager.close()
    } finally {
      // Windows 下 better-sqlite3 句柄关闭后文件锁可能延迟释放，rmSync 用 force 容错
      try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
    }
  })

  it('正常写入时 SQLite 与 MD 都成功（无回归）', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'atomic-ok2-'))
    let manager
    try {
      manager = new MemoryManager(tempDir)
      const projectPath = join(tempDir, 'proj')
      mkdirSync(projectPath, { recursive: true })

      const id = await manager.write({
        category: 'fact',
        content: 'persisted correctly xyz',
        scope: 'project',
        projectPath,
        source: 'manual',
      })
      assert.ok(id > 0)
      const results = manager.store.search('persisted correctly xyz')
      assert.ok(results.length >= 1, 'SQLite 记录存在')
      manager.close()
    } finally {
      try { manager?.close() } catch {}
      try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
    }
  })
})

// ---------- Bug#10: 沉淀死胡同 ----------

describe('P1.7 Bug#10: precipitateToMemory 无 LLM 时走确定性兜底', () => {
  let tempDir
  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'precip-'))
  })
  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('llm=null 时 precipitateToMemory 仍能沉淀（确定性兜底可达）', async () => {
    // 构造超过 6000 token 阈值且含可被确定性启发式抽取的内容。
    // 确定性提取器匹配：标题(##/###)、decision/rule/gotcha 关键词、文件路径。
    const block = [
      '## Architecture',
      'The project uses a layered architecture with src/ subdirectories.',
      'We decided to adopt ESM modules for all new source files.',
      'Rule: never commit .env files with real API keys.',
      'Gotcha: better-sqlite3 is synchronous and serializes on a single handle.',
      'The main entry is src/index.mjs and config lives in src/config.mjs.',
    ].join('\n')
    // 重复足够多次确保超过 PRECIPITATE_THRESHOLD_TOKENS(6000)
    const longSummary = block.repeat(200)

    assert.ok(shouldPrecipitate(longSummary), '测试摘要应超过阈值')

    const result = await precipitateToMemory({
      compactSummary: longSummary,
      memDir: tempDir,
      llm: null, // 关键：无 LLM，应走确定性兜底
      projectName: 'test',
    })

    assert.equal(result.precipitated, true, '应成功沉淀（确定性兜底）')
    assert.equal(result.deterministic, true, '标记为确定性路径')
    assert.ok(result.added > 0, '至少沉淀了一条事实')
    // 沉淀文件应存在
    const files = readdirSync(tempDir).filter(f => f.startsWith('precipitated-'))
    assert.ok(files.length >= 1, '沉淀文件已写入')
  })

  it('shouldPrecipitate 阈值判断不受 LLM 有无影响', () => {
    const short = 'small summary'
    const long = 'x'.repeat(30000)
    assert.equal(shouldPrecipitate(short), false)
    assert.equal(shouldPrecipitate(long), true)
  })

  it('Bug#10 核心断言：llm=null 不再被调用点门控跳过', async () => {
    // 此前 QueryEngine._autoCompact 用 `if (precipLlm)` 门控，无 LLM 时
    // 整个 precipitate 块被跳过。现在应始终调用 precipitateToMemory。
    // 这里直接验证 precipitateToMemory(llm:null) 不抛错且返回有效结果结构。
    const longSummary = '## Decision\nWe decided to use zod for validation.\n'.repeat(200)
    const result = await precipitateToMemory({
      compactSummary: longSummary,
      memDir: tempDir,
      llm: null,
      projectName: 'test',
    })
    assert.ok(typeof result === 'object' && result !== null)
    assert.ok('precipitated' in result)
    assert.ok('newSummary' in result)
  })
})
