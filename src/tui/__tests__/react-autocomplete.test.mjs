import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SlashCommands } from '../SlashCommands.mjs'
import { FileReference } from '../FileReference.mjs'

let distOk = false
let autocomplete
try {
  autocomplete = await import('../../../dist/tui/index.mjs')
  distOk = typeof autocomplete.resolveInputSuggestion === 'function'
} catch {
  distOk = false
}

describe('React TUI autocomplete helpers', { skip: !distOk }, () => {
  it('builds and accepts slash command suggestions', async () => {
    const slash = new SlashCommands()
    const suggestion = await autocomplete.resolveInputSuggestion('/mo', { slash })

    assert.equal(suggestion.visible, true)
    assert.equal(suggestion.type, 'command')
    const modelIndex = suggestion.items.findIndex((item) => item.name === 'model')
    assert.ok(modelIndex >= 0)
    assert.deepEqual(suggestion.trigger, { query: 'mo', start: 0, end: 3 })
    assert.equal(autocomplete.acceptSuggestion('/mo', { ...suggestion, selectedIndex: modelIndex }), '/model ')
  })

  it('moves suggestion selection within bounds', async () => {
    const slash = new SlashCommands()
    const suggestion = await autocomplete.resolveInputSuggestion('/m', { slash })
    const moved = autocomplete.moveSuggestionSelection(suggestion, 10)

    assert.equal(moved.selectedIndex, suggestion.items.length - 1)
    assert.equal(autocomplete.moveSuggestionSelection(moved, -10).selectedIndex, 0)
  })

  it('builds and accepts @file suggestions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-react-autocomplete-'))
    try {
      await mkdir(join(root, 'src'), { recursive: true })
      await writeFile(join(root, 'src', 'agent.mjs'), 'export const ok = true\n', 'utf8')

      const fileRef = new FileReference(root)
      const text = 'inspect @src/ag'
      const suggestion = await autocomplete.resolveInputSuggestion(text, { fileRef })

      assert.equal(suggestion.visible, true)
      assert.equal(suggestion.type, 'file')
      assert.equal(suggestion.items[0].displayPath, 'src/agent.mjs')
      assert.equal(autocomplete.acceptSuggestion(text, suggestion), 'inspect @src/agent.mjs')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('detects slash command triggers only before command arguments', () => {
    assert.deepEqual(autocomplete.detectCommandTrigger('/mo'), { query: 'mo', start: 0, end: 3 })
    assert.equal(autocomplete.detectCommandTrigger('/model mini'), null)
    assert.deepEqual(autocomplete.detectCommandTrigger('hello\n/mo'), { query: 'mo', start: 6, end: 9 })
  })
})
