import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { hasExecutable } from './builtin-servers.mjs'

describe('LSP executable detection boundary', () => {
  it('rejects shell-looking executable names before lookup', () => {
    assert.equal(hasExecutable('node; echo pwned'), false)
    assert.equal(hasExecutable('git && echo pwned'), false)
    assert.equal(hasExecutable(''), false)
  })
})
