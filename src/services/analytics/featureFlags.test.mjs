import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  feature,
  getAllFeatures,
  initializeFeatureFlags,
  setFeature,
  setFeatures,
} from './featureFlags.mjs'

describe('feature flag cache durability', () => {
  const dirs = []

  afterEach(() => {
    delete process.env.FEATURE_PROACTIVE
    initializeFeatureFlags()
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function tempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'feature-flags-'))
    dirs.push(dir)
    return dir
  }

  function writeCache(dir, value) {
    mkdirSync(join(dir, '.chovy-code'), { recursive: true })
    writeFileSync(join(dir, '.chovy-code', 'feature-flags.json'), value, 'utf-8')
  }

  it('uses defaults and environment overrides when no cache exists', () => {
    const dir = tempDir()
    process.env.FEATURE_PROACTIVE = 'true'

    initializeFeatureFlags(dir)

    assert.equal(feature('SKILL_SEARCH'), true)
    assert.equal(feature('PROACTIVE'), true)
  })

  it('persists feature flags to the project cache path and reloads them', () => {
    const dir = tempDir()
    const cachePath = join(dir, '.chovy-code', 'feature-flags.json')

    initializeFeatureFlags(dir)
    setFeature('PROACTIVE', true)

    assert.equal(existsSync(cachePath), true)
    const saved = JSON.parse(readFileSync(cachePath, 'utf-8'))
    assert.equal(saved.PROACTIVE, true)

    initializeFeatureFlags()
    assert.equal(feature('PROACTIVE'), false)

    initializeFeatureFlags(dir)
    assert.equal(feature('PROACTIVE'), true)
  })

  it('fails explicitly instead of ignoring malformed cache JSON', () => {
    const dir = tempDir()
    const cachePath = join(dir, '.chovy-code', 'feature-flags.json')
    writeCache(dir, '{ bad json')

    assert.throws(
      () => initializeFeatureFlags(dir),
      err => err.message.includes('Failed to parse feature flag cache') && err.message.includes(cachePath),
    )
  })

  it('rejects invalid feature flag cache shapes and values', () => {
    const dir = tempDir()
    writeCache(dir, JSON.stringify({ PROACTIVE: 'yes' }))

    assert.throws(
      () => initializeFeatureFlags(dir),
      err => err.message.includes('Feature flag PROACTIVE') && err.message.includes('must be a boolean'),
    )

    writeCache(dir, '[]')
    assert.throws(
      () => initializeFeatureFlags(dir),
      /Feature flag cache must contain an object/,
    )
  })

  it('ignores unknown cached flags but keeps known boolean flags', () => {
    const dir = tempDir()
    writeCache(dir, JSON.stringify({ PROACTIVE: true, UNKNOWN_FLAG: 'ignored' }))

    initializeFeatureFlags(dir)

    const flags = getAllFeatures()
    assert.equal(flags.PROACTIVE, true)
    assert.equal(Object.prototype.hasOwnProperty.call(flags, 'UNKNOWN_FLAG'), false)
  })

  it('rejects unknown or non-boolean feature flag writes', () => {
    const dir = tempDir()
    initializeFeatureFlags(dir)

    assert.throws(
      () => setFeature('UNKNOWN_FLAG', true),
      /Unknown feature flag: UNKNOWN_FLAG/
    )
    assert.throws(
      () => setFeature('PROACTIVE', 'true'),
      /Feature flag PROACTIVE must be a boolean/
    )
    assert.throws(
      () => setFeatures(null),
      /setFeatures expects an object/
    )
    assert.throws(
      () => setFeatures({ PROACTIVE: true, UNKNOWN_FLAG: false }),
      /Unknown feature flag: UNKNOWN_FLAG/
    )
  })
})
