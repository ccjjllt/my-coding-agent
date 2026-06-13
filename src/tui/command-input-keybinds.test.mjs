import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SlashCommands } from './SlashCommands.mjs'
import { KeybindManager } from './KeybindManager.mjs'
import { InputBox } from './InputBox.mjs'
import { ScreenManager } from './ScreenManager.mjs'
import { TUIApp } from './app/index.mjs'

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

describe('screen manager input parsing', () => {
  it('parses control, alt, and CSI keys used by the TUI', () => {
    const screen = new ScreenManager({
      stdin: fakeStream(),
      stdout: fakeStream(),
      useAlternateScreen: false,
    })
    const keys = []
    screen.on('key', key => keys.push(key))

    screen._onData('\x18c')
    screen._onData('\x1bf')
    screen._onData('\x1b[5~')
    screen._onData('\x1b[1;5C')

    assert.deepEqual(keys.map(key => key.name), ['x', 'char', 'f', 'pageup', 'right'])
    assert.equal(keys[0].ctrl, true)
    assert.equal(keys[2].alt, true)
    assert.equal(keys[4].ctrl, true)
  })
})

describe('TUI app key action routing', () => {
  it('routes advertised leader actions to slash commands', () => {
    const app = new TUIApp()
    app._render = () => {}
    const commands = []
    app.on('command', payload => commands.push(payload.command))

    for (const action of ['session_export', 'messages_undo', 'messages_redo', 'messages_copy', 'theme_list', 'help_show', 'init_project']) {
      assert.equal(app._handleAction(action), true, action)
    }

    assert.deepEqual(commands, ['export', 'rewind', 'redo', 'copy', 'theme', 'help', 'init'])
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

function fakeStream() {
  const listeners = new Map()
  return {
    columns: 100,
    rows: 30,
    isTTY: true,
    output: '',
    setEncoding() {},
    setRawMode() {},
    resume() {},
    pause() {},
    write(text) { this.output += text },
    on(event, fn) { listeners.set(event, fn) },
    removeListener(event) { listeners.delete(event) },
  }
}

describe('cli help smoke tests', () => {
  it('prints root and run help without starting a model call', () => {
    const rootHelp = spawnSync(node, ['bin/agent.mjs', '--help'], { cwd: root, encoding: 'utf-8' })
    assert.equal(rootHelp.status, 0)
    assert.match(rootHelp.stdout, /Usage: chovy/)

    const runHelp = spawnSync(node, ['bin/agent.mjs', 'run', '--help'], { cwd: root, encoding: 'utf-8' })
    assert.equal(runHelp.status, 0)
    assert.match(runHelp.stdout, /--format <format>/)
    assert.match(runHelp.stdout, /--session <id>/)
  })

  it('gives explicit run CLI model and mode options priority over config defaults', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'chovy-run-data-'))
    const explicitMissingProvider = spawnSync(node, [
      'bin/agent.mjs',
      'run',
      '--model', 'deepseek/deepseek-reasoner',
      '--mode', 'plan',
      '--format', 'json',
      'ping',
    ], {
      cwd: root,
      encoding: 'utf-8',
      env: { ...process.env, CHOVY_DATA_DIR: dataDir, DEEPSEEK_API_KEY: '' },
    })

    try {
      assert.equal(explicitMissingProvider.status, 1)
      assert.match(explicitMissingProvider.stdout, /Missing DEEPSEEK_API_KEY/)
      assert.doesNotMatch(explicitMissingProvider.stdout, /MiMo \(OpenAI\)/)

      const explicitMode = spawnSync(node, [
        'bin/agent.mjs',
        'run',
        '--model', 'mimo/mimo-v2.5-pro',
        '--mode', 'plan',
        '--format', 'json',
        'ping',
      ], { cwd: root, encoding: 'utf-8', env: { ...process.env, CHOVY_DATA_DIR: dataDir } })

      const firstLine = JSON.parse(explicitMode.stdout.trim().split('\n')[0])
      assert.equal(firstLine.type, 'run_start')
      assert.equal(firstLine.model, 'mimo-v2.5-pro')
      assert.equal(firstLine.mode, 'plan')
    } finally {
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps preflight run failures machine-readable in JSON format', () => {
    const missingFile = spawnSync(node, [
      'bin/agent.mjs',
      'run',
      '--model', 'mimo/mimo-v2.5-pro',
      '--format', 'json',
      '--file', 'definitely-missing-chovy-file.txt',
      'ping',
    ], { cwd: root, encoding: 'utf-8' })

    assert.equal(missingFile.status, 1)
    const event = JSON.parse(missingFile.stdout.trim())
    assert.deepEqual(event, {
      type: 'error',
      error: 'File not found: definitely-missing-chovy-file.txt',
    })
    assert.equal(missingFile.stderr.trim(), '')
  })
})
