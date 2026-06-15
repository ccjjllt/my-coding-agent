import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { SlashCommands } from './SlashCommands.mjs'
import { KeybindManager } from './KeybindManager.mjs'
import { InputBox } from './InputBox.mjs'
import { ScreenManager } from './ScreenManager.mjs'
import { TUIApp, buildFramePatch } from './app/index.mjs'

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
    screen._onData('\x1b[1;3C')

    assert.deepEqual(keys.map(key => key.name), ['x', 'char', 'f', 'pageup', 'right', 'right'])
    assert.equal(keys[0].ctrl, true)
    assert.equal(keys[2].alt, true)
    assert.equal(keys[4].ctrl, true)
    assert.equal(keys[5].alt, true)
    assert.equal(keys[5].meta, false)
  })

  it('D1: emits complete CJK / emoji code points instead of UTF-16 surrogate halves', () => {
    const screen = new ScreenManager({
      stdin: fakeStream(),
      stdout: fakeStream(),
      useAlternateScreen: false,
    })
    const keys = []
    screen.on('key', key => keys.push(key))

    // 你好 = 3 UTF-8 bytes each but 1 BMP code point each (U+4F60, U+597D)
    // 🀀 = U+1F000 (mahjong tile) → UTF-16 surrogate pair (2 JS chars)
    // abc mixed with CJK to ensure ASCII path still increments by 1.
    screen._onData('a你好b🀀c')

    const charKeys = keys.filter(k => k.name === 'char')
    assert.deepEqual(
      charKeys.map(k => k.char),
      ['a', '你', '好', 'b', '🀀', 'c'],
      'each code point must be emitted whole, no surrogate halves',
    )
    // 每个事件的 key 与 char 必须是完整字符（无半代理 \uD83C 这类残留）
    for (const k of charKeys) {
      assert.equal(k.key, k.char)
      assert.ok(!/[\uD800-\uDBFF\uDC00-\uDFFF]/.test(k.char) || k.char.length === 1 || k.char.length === 2,
        `完整 emoji 为 2 个 UTF-16 unit，但绝不能是孤立半代理: ${JSON.stringify(k.char)}`)
    }
  })
})

describe('TUI app key action routing', () => {
  it('routes advertised leader actions to slash commands', () => {
    const app = new TUIApp()
    app._render = () => {}
    const commands = []
    app.on('command', payload => commands.push(payload.command))

    for (const action of ['session_export', 'messages_undo', 'messages_redo', 'messages_copy', 'theme_list', 'help_show', 'init_project', 'editor_open']) {
      assert.equal(app._handleAction(action), true, action)
    }

    assert.deepEqual(commands, ['export', 'rewind', 'redo', 'copy', 'theme', 'help', 'init', 'watch'])
  })
})

describe('TUI frame diff rendering', () => {
  it('writes a full frame only for first render or size changes', () => {
    const first = buildFramePatch(null, 'one\ntwo', { nextSize: { width: 80, height: 24 } })
    assert.equal(first.full, true)
    assert.match(first.output, /^\x1b\[2J\x1b\[H/)

    const same = buildFramePatch('one\ntwo', 'one\ntwo', {
      previousSize: { width: 80, height: 24 },
      nextSize: { width: 80, height: 24 },
    })
    assert.equal(same.full, false)
    assert.equal(same.changedLines, 0)
    assert.equal(same.output, '')

    const changed = buildFramePatch('one\ntwo', 'one\nTWO', {
      previousSize: { width: 80, height: 24 },
      nextSize: { width: 80, height: 24 },
    })
    assert.equal(changed.full, false)
    assert.equal(changed.changedLines, 1)
    assert.equal(changed.output, '\x1b[2;1H\x1b[2KTWO')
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

describe('TUI-only entrypoint smoke tests', () => {
  it('prints TUI help from the product entrypoint', () => {
    const rootHelp = spawnSync(node, ['bin/tui.mjs', '--help'], { cwd: root, encoding: 'utf-8' })
    assert.equal(rootHelp.status, 0)
    assert.match(rootHelp.stdout, /Usage: chovy \[options\] \[project\]/)
    assert.match(rootHelp.stdout, /Start the Chovy Code full-screen terminal UI/)
  })
})
