import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { checkNodeVersion } from './setup/envCheck.mjs'
import { TUI_VERSION } from './tui/runtime/TUIRuntime.mjs'
import { renderHeader } from './utils/render.mjs'
import { NODE_ENGINE_RANGE, NODE_MIN_MAJOR, PRODUCT_NAME, PRODUCT_VERSION } from './version.mjs'

describe('product version and runtime requirements', () => {
  it('keeps product version constants aligned with package metadata and TUI', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))

    assert.equal(PRODUCT_VERSION, pkg.version)
    assert.equal(TUI_VERSION, pkg.version)
    assert.equal(NODE_ENGINE_RANGE, pkg.engines.node)
  })

  it('enforces the documented Node.js 20 runtime floor', () => {
    assert.equal(NODE_MIN_MAJOR, 20)
    assert.equal(checkNodeVersion('v19.9.0').ok, false)
    assert.match(checkNodeVersion('v19.9.0').error, /Node\.js >=20 required/)
    assert.equal(checkNodeVersion('v20.0.0').ok, true)
  })

  it('renders the current product name and version in the REPL header', () => {
    const header = renderHeader('ProviderName', 'model-x')

    assert.match(header, new RegExp(PRODUCT_NAME))
    assert.match(header, new RegExp(`v${PRODUCT_VERSION}`))
    assert.match(header, /ProviderName/)
    assert.match(header, /model-x/)
  })
})
