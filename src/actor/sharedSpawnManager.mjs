import { SpawnManager } from './SpawnManager.mjs'

const entries = new Map()

function closeEntry(key, entry) {
  try { entry.manager.close?.() } catch {}
  entries.delete(key)
}

function scheduleCloseAfterIdle(key, entry) {
  if (entry.idlePromise) return
  const waitForIdle = typeof entry.manager.waitForIdle === 'function'
    ? entry.manager.waitForIdle.bind(entry.manager)
    : async () => {}
  entry.idlePromise = Promise.resolve()
    .then(() => waitForIdle())
    .finally(() => {
      entry.idlePromise = null
      if (entry.users === 0) closeEntry(key, entry)
    })
}

/**
 * Acquire a per-workspace SpawnManager for tool calls that may start
 * background actors. The manager stays alive until background work becomes
 * idle, so later status/cancel/wait calls in the same process can reach the
 * active AbortController instead of only reading persisted database state.
 */
export function acquireSpawnManager(baseDir, options = {}) {
  const key = baseDir
  let entry = entries.get(key)
  if (!entry) {
    const manager = options.factory
      ? options.factory(baseDir)
      : new SpawnManager(baseDir, options.managerOptions || {})
    entry = { manager, users: 0, idlePromise: null }
    entries.set(key, entry)
  }

  entry.users++

  return {
    manager: entry.manager,
    release({ background = false } = {}) {
      entry.users = Math.max(0, entry.users - 1)
      if (background) {
        scheduleCloseAfterIdle(key, entry)
        return
      }
      if (entry.users === 0 && !entry.idlePromise) closeEntry(key, entry)
    },
  }
}

export async function waitForSharedSpawnManagersIdle() {
  const pending = [...entries.values()].map(entry => entry.idlePromise).filter(Boolean)
  if (pending.length) await Promise.allSettled(pending)
}

export function resetSharedSpawnManagersForTests() {
  for (const [key, entry] of entries) closeEntry(key, entry)
  entries.clear()
}
