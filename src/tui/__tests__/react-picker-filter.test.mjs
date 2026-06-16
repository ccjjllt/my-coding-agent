import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let tui
let distOk = false
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.filterPickerIndices === 'function'
} catch {
  distOk = false
}

describe('Picker type-ahead filter (O5)', { skip: !distOk }, () => {
  it('returns full set when query is empty', () => {
    const result = tui.filterPickerIndices(['terminal', 'mono', 'contrast'], '')
    assert.deepEqual(result, [0, 1, 2])
  })

  it('filters by case-insensitive substring across multiple fields', () => {
    const items = [
      { label: 'Anthropic / claude-sonnet-4', providerKey: 'anthropic', protocol: 'anthropic' },
      { label: 'GLM / glm-4-plus', providerKey: 'glm', protocol: 'openai' },
      { label: 'MiMo / mimo-v2.5-pro', providerKey: 'mimo_anthropic', protocol: 'anthropic' },
    ]
    assert.deepEqual(tui.filterPickerIndices(items, 'glm'), [1])
    assert.deepEqual(tui.filterPickerIndices(items, 'anthropic'), [0, 2])
    assert.deepEqual(tui.filterPickerIndices(items, 'mimo openai'), [])
    assert.deepEqual(tui.filterPickerIndices(items, 'mimo anthropic'), [2])
  })

  it('maps filtered selection back to the original index', () => {
    const items = ['terminal', 'mono', 'contrast', 'gray', 'ios']
    const filtered = tui.filterPickerIndices(items, 'o')
    // Items containing 'o': terminal? no. mono? yes. contrast? yes. gray? no. ios? yes.
    assert.deepEqual(filtered, [1, 2, 4])
    assert.equal(tui.pickerSelectedOriginalIndex(filtered, 0), 1)
    assert.equal(tui.pickerSelectedOriginalIndex(filtered, 1), 2)
    assert.equal(tui.pickerSelectedOriginalIndex(filtered, 2), 4)
    // Out of range clamps to last
    assert.equal(tui.pickerSelectedOriginalIndex(filtered, 99), 4)
  })
})
