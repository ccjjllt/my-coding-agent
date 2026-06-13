import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { AutoCheckpoint } from '../AutoCheckpoint.mjs'

describe('AutoCheckpoint', () => {
  let checkpoint

  beforeEach(() => {
    checkpoint = new AutoCheckpoint(null, 5)
  })

  it('does not checkpoint before interval', async () => {
    for (let i = 0; i < 4; i++) {
      assert.equal(await checkpoint.shouldCheckpoint(), false)
    }
  })

  it('checkpoints at interval', async () => {
    for (let i = 0; i < 5; i++) {
      await checkpoint.shouldCheckpoint()
    }
    assert.equal(await checkpoint.shouldCheckpoint(), true)
  })

  it('checkpoints early under token pressure', async () => {
    assert.equal(await checkpoint.shouldCheckpoint({ tokenUsage: { used: 81, limit: 100 } }), true)
  })

  it('checkpoints before compaction or when forced', async () => {
    assert.equal(await checkpoint.shouldCheckpoint({ beforeCompaction: true }), true)
    await checkpoint.save('ses_1', {})
    assert.equal(await checkpoint.shouldCheckpoint({ force: true }), true)
  })

  it('resets after checkpoint', async () => {
    for (let i = 0; i < 5; i++) {
      await checkpoint.shouldCheckpoint()
    }
    await checkpoint.save('ses_1', {})
    for (let i = 0; i < 4; i++) {
      assert.equal(await checkpoint.shouldCheckpoint(), false)
    }
  })
})
