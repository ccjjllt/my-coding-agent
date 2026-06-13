import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { FormatterExecutor } from './FormatterExecutor.mjs'

describe('FormatterExecutor command boundary', () => {
  it('rejects unsafe Windows shell fallback arguments', () => {
    const executor = new FormatterExecutor({ registry: null })
    const command = ['missing-formatter', 'file.js & echo hacked']

    assert.equal(executor._canShellFallback(command), false)
  })

  it('keeps shell fallback available for ordinary spaced paths', () => {
    const executor = new FormatterExecutor({ registry: null })
    const command = ['missing-formatter', 'dir with spaces/file.js']

    assert.equal(executor._canShellFallback(command), true)
  })
})
