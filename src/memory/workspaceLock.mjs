import { mkdir, readFile, rm, stat, writeFile } from 'fs/promises'
import { dirname, join } from 'path'

const DEFAULT_STALE_MS = 6 * 60 * 60 * 1000

export class WorkspaceLockBusyError extends Error {
  constructor(lockDir) {
    super(`workspace lock is already held: ${lockDir}`)
    this.name = 'WorkspaceLockBusyError'
    this.code = 'ELOCKED'
    this.path = lockDir
  }
}

/**
 * P1.8：检测一个 pid 是否仍存活（跨平台）。
 * Windows 用 tasklist，POSIX 用 process.kill(pid, 0)。
 * 失败时保守返回 true（认为存活），避免误删活锁。
 */
function isPidAlive(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // ESRCH = 进程不存在；EPERM = 进程存在但无权限（仍视为存活）
    return err?.code !== 'ESRCH'
  }
}

/**
 * P1.8：判断锁是否过期。此前仅用 mtime，6h 内的崩溃残留锁不会被清，
 * 且 6h 后误删活锁（owner.json 记了 pid 却从不查活）。
 * 现在：mtime 过期时，读 owner.json 的 pid 检查存活——
 *   - pid 仍存活 → 锁被活进程持有，不过期（返回 false）
 *   - pid 不存在 → 崩溃残留，过期（返回 true）
 */
async function isStale(lockDir, staleMs) {
  if (!Number.isFinite(staleMs) || staleMs <= 0) return false
  let info
  try {
    info = await stat(lockDir)
  } catch (err) {
    if (err?.code === 'ENOENT') return true
    throw err
  }
  if (Date.now() - info.mtimeMs <= staleMs) return false

  // mtime 已过期：读 owner.json 查 pid 活性，避免误删活锁
  try {
    const ownerRaw = await readFile(join(lockDir, 'owner.json'), 'utf-8')
    const owner = JSON.parse(ownerRaw)
    if (owner?.pid && isPidAlive(owner.pid)) {
      return false // 持有进程仍存活，锁不过期
    }
  } catch {
    // owner.json 缺失/损坏：无法确认持有者活性，保守按过期处理（mtime 已过）
  }
  return true
}

async function acquireWorkspaceLock(lockDir, { staleMs = DEFAULT_STALE_MS } = {}) {
  await mkdir(dirname(lockDir), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await mkdir(lockDir)
      await writeFile(join(lockDir, 'owner.json'), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2), 'utf-8')
      return true
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
      if (attempt === 0 && await isStale(lockDir, staleMs)) {
        await rm(lockDir, { recursive: true, force: true })
        continue
      }
      return false
    }
  }
  return false
}

export async function withWorkspaceLock(lockDir, fn, options = {}) {
  const acquired = await acquireWorkspaceLock(lockDir, options)
  if (!acquired) throw new WorkspaceLockBusyError(lockDir)
  try {
    return await fn()
  } finally {
    await rm(lockDir, { recursive: true, force: true }).catch(() => {})
  }
}
