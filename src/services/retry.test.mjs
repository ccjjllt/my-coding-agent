import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { calculateDelay, shouldRetry, withRetry } from './retry.mjs'

describe('retry service', () => {
  it('retries transient server errors and then returns the successful result', async () => {
    let attempts = 0
    const retries = []

    const result = await withRetry(async () => {
      attempts += 1
      if (attempts === 1) {
        const err = new Error('temporary outage')
        err.status = 500
        throw err
      }
      return 'ok'
    }, {
      maxRetries: 1,
      sleepFn: async () => {},
      onRetry: info => retries.push(info),
    })

    assert.equal(result, 'ok')
    assert.equal(attempts, 2)
    assert.equal(retries.length, 1)
  })

  it('does not retry authentication failures', async () => {
    let attempts = 0

    await assert.rejects(async () => {
      await withRetry(async () => {
        attempts += 1
        const err = new Error('bad key')
        err.status = 401
        throw err
      }, {
        maxRetries: 5,
        sleepFn: async () => {},
      })
    }, /bad key/)

    assert.equal(attempts, 1)
  })

  it('uses Retry-After headers when calculating 429 delays', () => {
    const err = new Error('rate limited')
    err.status = 429
    err.headers = new Headers({ 'retry-after': '2' })

    assert.equal(calculateDelay(0, err), 2000)
  })

  it('does not retry abort errors', () => {
    const err = new Error('cancelled')
    err.name = 'AbortError'
    err.code = 'ABORT_ERR'

    assert.equal(shouldRetry(err, 0, 3, true), false)
  })

  it('cancels retry waits through the parent signal', async () => {
    const controller = new AbortController()
    let attempts = 0
    let capturedSignal = null

    await assert.rejects(async () => {
      await withRetry(async () => {
        attempts += 1
        const err = new Error('temporary outage')
        err.status = 500
        throw err
      }, {
        maxRetries: 3,
        signal: controller.signal,
        sleepFn: async (_delay, signal) => {
          capturedSignal = signal
          controller.abort(new Error('cancelled'))
          throw signal.reason
        },
      })
    }, /cancelled/)

    assert.equal(attempts, 1)
    assert.equal(capturedSignal, controller.signal)
  })
})
