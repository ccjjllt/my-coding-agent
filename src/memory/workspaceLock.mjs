import { mkdir, rm, stat, writeFile } from 'fs/promises'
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

async function isStale(lockDir, staleMs) {
  if (!Number.isFinite(staleMs) || staleMs <= 0) return false
  try {
    const info = await stat(lockDir)
    return Date.now() - info.mtimeMs > staleMs
  } catch (err) {
    if (err?.code === 'ENOENT') return true
    throw err
  }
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
