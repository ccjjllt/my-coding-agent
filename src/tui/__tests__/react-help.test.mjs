import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { BUILTIN_COMMANDS, listCommandsByCategory } from '../CommandCatalog.mjs'

let distOk = false
let tui
try {
  tui = await import('../../../dist/tui/index.mjs')
  distOk = typeof tui.buildHelpGroups === 'function'
} catch {
  distOk = false
}

describe('React TUI help catalog alignment', { skip: !distOk }, () => {
  it('renders help groups from the complete shared command catalog', () => {
    const groups = tui.buildHelpGroups()
    const expectedCategories = Array.from(listCommandsByCategory(BUILTIN_COMMANDS).keys())
    const entries = groups.flatMap(group => group.entries)
    const names = new Set(entries.map(entry => entry.name))

    assert.deepEqual(groups.map(group => group.category), expectedCategories)
    assert.equal(entries.length, BUILTIN_COMMANDS.length)

    for (const command of BUILTIN_COMMANDS) {
      assert.ok(names.has(command.name), `missing /${command.name}`)
    }

    for (const name of ['context', 'cost', 'plugin', 'mcp', 'worktree', 'voice', 'watch', 'lsp']) {
      assert.ok(names.has(name), `help should expose /${name}`)
    }
  })

  it('preserves command usage and keybind metadata for the panel renderer', () => {
    const entries = tui.buildHelpGroups().flatMap(group => group.entries)
    const compact = entries.find(entry => entry.name === 'compact')
    const help = entries.find(entry => entry.name === 'help')

    assert.equal(compact.usage, '/compact [instruction]')
    assert.equal(compact.keybind, '<leader>c')
    assert.equal(help.keybind, '<leader>h')
  })

  it('paginates the full help catalog for bounded terminal heights', () => {
    const rows = tui.flattenHelpRows(tui.buildHelpGroups())
    const first = tui.getVisibleHelpRows(rows, 0, 6)
    const last = tui.getVisibleHelpRows(rows, 999, 6)

    assert.ok(rows.length > BUILTIN_COMMANDS.length)
    assert.equal(first.rows.length, 6)
    assert.equal(first.start, 0)
    assert.equal(first.hasPrevious, false)
    assert.equal(first.hasNext, true)

    assert.equal(last.rows.length, 6)
    assert.equal(last.end, rows.length)
    assert.equal(last.hasPrevious, true)
    assert.equal(last.hasNext, false)
  })

  it('clamps help scroll offsets to the visible row range', () => {
    assert.equal(tui.clampHelpScroll(-10, 20, 5), 0)
    assert.equal(tui.clampHelpScroll(8, 20, 5), 8)
    assert.equal(tui.clampHelpScroll(100, 20, 5), 15)
    assert.equal(tui.clampHelpScroll(100, 4, 8), 0)
  })
})
