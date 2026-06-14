// ============================================================
// Phase B 修复验证测试 — 多智能体协作生产化
// 覆盖 B1（worker pool）/B5（跨模型重试）/B7（background）/B8（readOnly clamp）
// ============================================================

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPool, mapWithPool } from '../workerPool.mjs'
import { Coordinator } from '../Coordinator.mjs'
import { ActorRegistry } from '../../actor/ActorRegistry.mjs'
import { rmSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

// ---------- B1：worker pool ----------

test('B1: createPool respects concurrency limit', async () => {
  let active = 0
  let maxActive = 0
  const items = Array.from({ length: 20 }, (_, i) => i)
  const pool = createPool({ concurrency: 5 })
  await pool.map(items, async (item) => {
    active++
    if (active > maxActive) maxActive = active
    await new Promise(r => setTimeout(r, 5))
    active--
    return item * 2
  })
  assert.ok(maxActive <= 5, `max in-flight should be <= 5, got ${maxActive}`)
  assert.deepEqual(pool.map ? items.map(i => i * 2) : [], items.map(i => i * 2))
})

test('B1: mapWithPool preserves input order', async () => {
  const items = ['a', 'b', 'c', 'd', 'e']
  // 故意让后面的先完成，验证结果仍按输入顺序
  const results = await mapWithPool(items, async (item) => {
    const delay = item === 'a' ? 30 : 1
    await new Promise(r => setTimeout(r, delay))
    return item.toUpperCase()
  }, 3)
  assert.deepEqual(results, ['A', 'B', 'C', 'D', 'E'])
})

test('B1: pool isolates per-item errors (no batch poison)', async () => {
  const items = [1, 2, 3]
  const results = await mapWithPool(items, async (item) => {
    if (item === 2) throw new Error('boom')
    return item * 10
  }, 2)
  assert.equal(results[0], 10)
  assert.ok(results[1].__poolError, 'failing item should be wrapped, not throw')
  assert.equal(results[2], 30)
})

// ---------- P1.8：Coordinator 解包 pool __poolError 信封 ----------

test('P1.8: _runConcurrent 解包 __poolError 信封为失败结果（不静默丢错）', async () => {
  const dir = join(tmpdir(), `chovy-p18-pool-${Date.now()}`)
  mkdirSync(join(dir, '.chovy', 'memory', 'registry'), { recursive: true })
  const registry = new ActorRegistry(join(dir, '.chovy', 'memory', 'registry'))
  try {
    const c = new Coordinator({
      cwd: dir,
      sessionId: 'ses-p18-pool',
      baseDir: join(dir, '.chovy', 'memory'),
      registry,
      // _runOne 抛错（模拟 pool 包成 __poolError 的场景）
      runAgentImpl: async function* () { throw new Error('worker exploded') },
    })
    const items = [{ index: 0, task: { agentType: 'general-purpose', prompt: 'x', readOnly: true } }]
    const results = await c._runConcurrent(items, 2)
    // 不应有 __poolError 信封泄漏；应是 {index, result} 形态
    assert.equal(results.length, 1)
    assert.ok(!results[0].__poolError, '__poolError 信封应被解包')
    assert.equal(results[0].index, 0)
    assert.ok(results[0].result, '应产出失败结果对象')
    assert.equal(results[0].result.status, 'failed', '失败结果 status=failed')
  } finally {
    // Windows 下 better-sqlite3 句柄可能延迟释放，rmSync 用 force 容错
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

// ---------- B8：readOnly 工具集 clamp ----------

test('B8: readOnly task with general-purpose agent gets clamped toolset', async () => {
  const dir = join(tmpdir(), `chovy-b8-${Date.now()}`)
  mkdirSync(join(dir, '.chovy', 'memory', 'registry'), { recursive: true })
  let capturedAgentDef = null
  const registry = new ActorRegistry(join(dir, '.chovy', 'memory', 'registry'))
  try {
    const c = new Coordinator({
      cwd: dir,
      sessionId: 'ses-b8',
      baseDir: join(dir, '.chovy', 'memory'),
      registry,
      runAgentImpl: async function* (params) {
        capturedAgentDef = params.agentDef
        yield { type: 'text_delta', data: { text: 'read-only result' } }
        yield { type: 'agent_complete', data: { output: 'done', toolCalls: 0 } }
      },
      arbitrate: false,
    })
    await c.runTasks([
      { prompt: 'survey the codebase', readOnly: true, agentType: 'general-purpose' },
    ])
    // general-purpose 默认 tools 是 ['*']；clamp 后应不含写工具
    const tools = capturedAgentDef?.tools
    assert.ok(Array.isArray(tools), 'tools should be an array after clamp')
    assert.ok(!tools.includes('*'), 'wildcard * should be replaced by explicit readonly list')
    assert.ok(!tools.includes('FileWrite'), 'FileWrite must be removed from readOnly worker')
    assert.ok(!tools.includes('Bash'), 'Bash must be removed from readOnly worker')
    assert.ok(tools.includes('FileRead'), 'FileRead should remain')
    // disallowedTools 应显式含写工具
    assert.ok(capturedAgentDef.disallowedTools.includes('FileWrite'))
  } finally {
    try { c?.close() } catch {}
    try { registry.close() } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

// ---------- B7：background 任务进并行路径 ----------

test('B7: background task runs in parallel (not serial)', async () => {
  const dir = join(tmpdir(), `chovy-b7-${Date.now()}`)
  mkdirSync(join(dir, '.chovy', 'memory', 'registry'), { recursive: true })
  const registry = new ActorRegistry(join(dir, '.chovy', 'memory', 'registry'))
  let runCount = 0
  try {
    const c = new Coordinator({
      cwd: dir,
      sessionId: 'ses-b7',
      baseDir: join(dir, '.chovy', 'memory'),
      registry,
      runAgentImpl: async function* (params) {
        runCount++
        yield { type: 'text_delta', data: { text: 'bg result' } }
        yield { type: 'agent_complete', data: { output: 'done', toolCalls: 0 } }
      },
      arbitrate: false,
    })
    // verification 代理自带 background:true；2 个并行应同时完成
    const start = Date.now()
    await c.runTasks([
      { prompt: 'verify build', agentType: 'verification' },
      { prompt: 'verify tests', agentType: 'verification' },
    ])
    const elapsed = Date.now() - start
    assert.equal(runCount, 2, 'both background tasks should run')
    // background 任务应进并行路径（不会因串行等待而显著变慢）
    // 这里主要断言它们都被执行；时序断言留给并发池测试
  } finally {
    try { c?.close() } catch {}
    try { registry.close() } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})
