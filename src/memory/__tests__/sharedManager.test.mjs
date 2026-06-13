import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { closeMemoryManager, getMemoryManager } from '../sharedManager.mjs'

describe('shared memory manager lifecycle', () => {
  let dirs = []

  afterEach(() => {
    closeMemoryManager()
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
    dirs = []
  })

  function tempMemoryRoot() {
    const dir = mkdtempSync(join(tmpdir(), 'shared-memory-manager-'))
    dirs.push(dir)
    return join(dir, 'memory')
  }

  it('closes and clears the shared manager for a matching base directory', () => {
    const baseDir = tempMemoryRoot()
    const manager = getMemoryManager(baseDir)

    assert.equal(closeMemoryManager(baseDir), true)
    assert.equal(manager.store.db.open, false)

    const next = getMemoryManager(baseDir)
    assert.notEqual(next, manager)
    assert.equal(next.store.db.open, true)
  })

  it('keeps the shared manager open when closing a different base directory', () => {
    const baseDir = tempMemoryRoot()
    const otherDir = tempMemoryRoot()
    const manager = getMemoryManager(baseDir)

    assert.equal(closeMemoryManager(otherDir), false)
    assert.equal(manager.store.db.open, true)

    closeMemoryManager(baseDir)
    assert.equal(manager.store.db.open, false)
  })
})
