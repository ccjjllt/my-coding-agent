// ============================================================
// Provider resolution tests
// ============================================================

import { describe, it } from 'node:test'
import assert from 'node:assert'
import { findConfiguredProvider, resolveProvider } from './providers.mjs'

describe('Provider resolution', () => {
  it('resolves provider/model references and applies provider options', () => {
    const resolved = resolveProvider('mimo/mimo-v2.5-flash', {
      provider: {
        mimo: {
          options: {
            apiKey: 'config-key',
            baseURL: 'https://example.com/v1',
            timeout: 1234,
            chunkTimeout: 5678,
          },
        },
      },
    })

    assert.strictEqual(resolved.providerKey, 'mimo')
    assert.strictEqual(resolved.model, 'mimo-v2.5-flash')
    assert.strictEqual(resolved.provider.baseUrl, 'https://example.com/v1')
    assert.strictEqual(resolved.provider.options.apiKey, 'config-key')
    assert.strictEqual(resolved.provider.options.timeout, 1234)
    assert.strictEqual(resolved.provider.options.chunkTimeout, 5678)
  })

  it('finds providers configured only through config apiKey', () => {
    const previous = process.env.MIMO_API_KEY
    delete process.env.MIMO_API_KEY
    try {
      const resolved = findConfiguredProvider({
        provider: {
          mimo: { options: { apiKey: 'from-config' } },
        },
      })

      assert.ok(resolved)
      assert.strictEqual(resolved.providerKey, 'mimo')
      assert.strictEqual(resolved.provider.options.apiKey, 'from-config')
    } finally {
      if (previous === undefined) delete process.env.MIMO_API_KEY
      else process.env.MIMO_API_KEY = previous
    }
  })

  it('honors disabled_providers before matching by model name', () => {
    assert.throws(
      () => resolveProvider('mimo/mimo-v2.5-pro', { disabled_providers: ['mimo'] }),
      /Provider disabled by config: mimo/,
    )
  })

  it('honors enabled_providers as an allowlist', () => {
    const resolved = resolveProvider('mimo-v2.5-pro', {
      enabled_providers: ['anthropic'],
      provider: {
        anthropic: { options: { apiKey: 'anthropic-key' } },
      },
    })

    assert.strictEqual(resolved.providerKey, 'anthropic')
    assert.strictEqual(resolved.provider.options.apiKey, 'anthropic-key')
  })
})
