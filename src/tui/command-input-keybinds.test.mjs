import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { SlashCommands } from './SlashCommands.mjs'
import { KeybindManager } from './KeybindManager.mjs'
import { InputBox } from './InputBox.mjs'

const root = resolve(import.meta.dirname, '..', '..')
const node = process.execPath

describe('command catalog slash commands', () => {
  it('resolves aliases to their canonical command', () => {
    const slash = new SlashCommands()

    const compact = slash.execute('/summarize keep recent tool output')
    assert.equal(compact.command, 'compact')
    assert.equal(compact.method, 'cmdCompact')
    assert.equal(compact.args, 'keep recent tool output')

    const exit = slash.execute('/q')
    assert.equal(exit.command, 'exit')
    assert.equal(exit.method, 'handleClose')
  })

  it('returns useful suggestions for unknown commands', () => {
    const slash = new SlashCommands()
    const result = slash.parse('/compct now')

    assert.equal(result.found, false)
    assert.match(result.error, /Unknown command: \/compct/)
    assert.ok(result.suggestions.some(command => command.name === 'compact'))
  })
})

describe('leader keybinds', () => {
  it('uses a two-step leader sequence', () => {
    const manager = new KeybindManager({ leaderTimeoutMs: 100 })

    assert.equal(manager.handleKey({ key: 'c', ctrl: false, shift: false, alt: false, meta: false }), null)
    assert.equal(manager.handleKey({ key: 'x', ctrl: true, shift: false, alt: false, meta: false }), null)
    assert.equal(manager.handleKey({ key: 'c', ctrl: false, shift: false, alt: false, meta: false }), 'session_compact')
  })

  it('matches leader aliases and terminal meta events', () => {
    const manager = new KeybindManager({ leaderTimeoutMs: 100 })
    manager.setKeybind('jump_word', 'alt+f')

    manager.handleKey({ key: 'x', ctrl: true, shift: false, alt: false, meta: false })
    assert.equal(manager.handleKey({ key: 'q', ctrl: false, shift: false, alt: false, meta: false }), 'app_exit')
    assert.equal(manager.match('jump_word', { key: 'f', ctrl: false, shift: false, alt: false, meta: true }), true)
  })
})

describe('input box key actions', () => {
  it('handles newline and word editing actions', () => {
    const input = new InputBox()
    input.setText('alpha beta')
    input.cursorCol = 0

    assert.equal(input.handleKey({ name: 'f', ctrl: false, alt: true, meta: false, shift: false }), true)
    assert.equal(input.cursorCol, 5)

    assert.equal(input.handleAction('input_newline'), true)
    assert.equal(input.getText(), 'alpha\n beta')
  })

  it('deletes the next word with alt+d or an action', () => {
    const input = new InputBox()
    input.setText('alpha beta gamma')
    input.cursorCol = 6

    assert.equal(input.handleKey({ name: 'd', ctrl: false, alt: true, meta: false, shift: false }), true)
    assert.equal(input.getText(), 'alpha  gamma')

    input.handleAction('input_delete_word_forward')
    assert.equal(input.getText(), 'alpha ')
  })
})

describe('cli help smoke tests', () => {
  it('prints root and run help without starting a model call', () => {
    const rootHelp = spawnSync(node, ['bin/agent.mjs', '--help'], { cwd: root, encoding: 'utf-8' })
    assert.equal(rootHelp.status, 0)
    assert.match(rootHelp.stdout, /Usage: agent/)

    const runHelp = spawnSync(node, ['bin/agent.mjs', 'run', '--help'], { cwd: root, encoding: 'utf-8' })
    assert.equal(runHelp.status, 0)
    assert.match(runHelp.stdout, /--format <format>/)
    assert.match(runHelp.stdout, /--session <id>/)
  })
})
