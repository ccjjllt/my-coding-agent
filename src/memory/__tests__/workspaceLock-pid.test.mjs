// ============================================================
// P1.8 workspaceLock PID 活性回归测试
//
// 此前 isStale 仅用 mtime 判断锁过期：
//   - 6h 内崩溃残留锁不会被清（持有进程已死但 mtime 新鲜）
//   - 6h 后误删活锁（owner.json 记了 pid 却从不查活）
// P1.8 改为：mtime 过期时读 owner.json 查 pid 存活——
//   pid 存活 → 不过期（活锁）；pid 不存在 → 过期（崩溃残留）
// ============================================================

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, utimesSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { withWorkspaceLock, WorkspaceLockBusyError } from '../workspaceLock.mjs'

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'wslock-pid-'))
  return Promise.resolve(fn(dir)).finally(() => {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  })
}

describe('P1.8: workspaceLock PID 活性检查', () => {
  test('活进程持有的锁（pid 存活）即使 mtime 过期也不被误删', async () => withTempDir(async (dir) => {
    const lockDir = join(dir, 'active-lock')
    // 模拟一个活进程持有的锁：owner.json 记当前 pid
    mkdirSync(lockDir, { recursive: true })
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
    // 把 mtime 设到很久以前（超过 staleMs）
    const oldTime = new Date(Date.now() - 10 * 60 * 60 * 1000) // 10h 前
    utimesSync(lockDir, oldTime, oldTime)

    // 尝试获取锁：pid 存活 → 应判定为活锁，返回 busy
    await assert.rejects(
      () => withWorkspaceLock(lockDir, async () => 'should not run', { staleMs: 6 * 60 * 60 * 1000 }),
      (err) => {
        assert.ok(err instanceof WorkspaceLockBusyError, '应抛 WorkspaceLockBusyError')
        return true
      },
    )
  }))

  test('崩溃残留锁（pid 不存在）mtime 过期后被清理', async () => withTempDir(async (dir) => {
    const lockDir = join(dir, 'stale-lock')
    mkdirSync(lockDir, { recursive: true })
    // pid 设为一个几乎肯定不存在的值（如 999999）
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }))
    const oldTime = new Date(Date.now() - 10 * 60 * 60 * 1000) // 10h 前
    utimesSync(lockDir, oldTime, oldTime)

    // pid 不存在 + mtime 过期 → 锁被清理，新持有者能获取
    const result = await withWorkspaceLock(lockDir, async () => 'acquired', { staleMs: 6 * 60 * 60 * 1000 })
    assert.equal(result, 'acquired', '崩溃残留锁被清理，新持有者成功获取')
  }))

  test('owner.json 缺失/损坏时回退到 mtime 判断（保守过期）', async () => withTempDir(async (dir) => {
    const lockDir = join(dir, 'corrupt-lock')
    mkdirSync(lockDir, { recursive: true })
    // 不写 owner.json（模拟损坏/缺失）
    const oldTime = new Date(Date.now() - 10 * 60 * 60 * 1000)
    utimesSync(lockDir, oldTime, oldTime)

    const result = await withWorkspaceLock(lockDir, async () => 'acquired', { staleMs: 6 * 60 * 60 * 1000 })
    assert.equal(result, 'acquired', 'owner.json 缺失时按 mtime 过期清理')
  }))

  test('新鲜锁（mtime 未过期）即使 pid 不存在也不被清理', async () => withTempDir(async (dir) => {
    const lockDir = join(dir, 'fresh-lock')
    mkdirSync(lockDir, { recursive: true })
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({ pid: 999999 }))
    // mtime 新鲜（不设旧时间）

    await assert.rejects(
      () => withWorkspaceLock(lockDir, async () => 'should not run', { staleMs: 6 * 60 * 60 * 1000 }),
      (err) => err instanceof WorkspaceLockBusyError,
    )
  }))
})
