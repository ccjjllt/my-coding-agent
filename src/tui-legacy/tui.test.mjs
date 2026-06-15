// ============================================================
// TUI 模块测试
// ============================================================

import { describe, it } from 'node:test'
import assert from 'node:assert'
import { InputBox } from './InputBox.mjs'
import { FileReference } from './FileReference.mjs'
import { ShellExecutor, MAX_TUI_SHELL_OUTPUT_BYTES } from './ShellExecutor.mjs'
import { SlashCommands } from './SlashCommands.mjs'
import { TUIConfig } from './TUIConfig.mjs'

describe('InputBox', () => {
  it('appendText appends external prompt text and notifies changes', () => {
    const changes = []
    const input = new InputBox({ onChange: text => changes.push(text) })
    input.setText('Review')

    const next = input.appendText('@src/app.mjs')

    assert.strictEqual(next, 'Review @src/app.mjs')
    assert.strictEqual(input.getText(), 'Review @src/app.mjs')
    assert.deepStrictEqual(changes, ['Review @src/app.mjs'])
  })

  it('初始状态态应为空', () => {
    const input = new InputBox()
    assert.strictEqual(input.getText(), '')
    assert.deepStrictEqual(input.lines, [''])
  })

  it('setText 应正确设置文', () => {
    const input = new InputBox()
    input.setText('hello\nworld')
    assert.strictEqual(input.getText(), 'hello\nworld')
    assert.deepStrictEqual(input.lines, ['hello', 'world'])
  })

  it('clear 应清空输入', () => {
    const input = new InputBox()
    input.setText('hello')
    input.clear()
    assert.strictEqual(input.getText(), '')
  })

  it('handleKey 应处理普通字', () => {
    const input = new InputBox()
    input.handleKey({ name: 'a', ctrl: false, meta: false, shift: false })
    assert.strictEqual(input.getText(), 'a')
  })

  it('handleKey 应处理退', () => {
    const input = new InputBox()
    input.setText('abc')
    input.cursorCol = 3
    input.handleKey({ name: 'backspace', ctrl: false, meta: false, shift: false })
    assert.strictEqual(input.getText(), 'ab')
  })

  it('handleKey 应处?Delete', () => {
    const input = new InputBox()
    input.setText('abc')
    input.cursorCol = 1
    input.handleKey({ name: 'delete', ctrl: false, meta: false, shift: false })
    assert.strictEqual(input.getText(), 'ac')
  })

  it('handleKey 应处理光标移', () => {
    const input = new InputBox()
    input.setText('abc')
    input.cursorCol = 1

    input.handleKey({ name: 'left', ctrl: false, meta: false, shift: false })
    assert.strictEqual(input.cursorCol, 0)

    input.handleKey({ name: 'right', ctrl: false, meta: false, shift: false })
    assert.strictEqual(input.cursorCol, 1)
  })

  it('handleKey 应处?Home/End', () => {
    const input = new InputBox()
    input.setText('abc')
    input.cursorCol = 1

    input.handleKey({ name: 'home', ctrl: false, meta: false, shift: false })
    assert.strictEqual(input.cursorCol, 0)

    input.handleKey({ name: 'end', ctrl: false, meta: false, shift: false })
    assert.strictEqual(input.cursorCol, 3)
  })

  it('handleKey 应处?Ctrl+A/E', () => {
    const input = new InputBox()
    input.setText('abc')
    input.cursorCol = 1

    input.handleKey({ name: 'a', ctrl: true, meta: false, shift: false })
    assert.strictEqual(input.cursorCol, 0)

    input.handleKey({ name: 'e', ctrl: true, meta: false, shift: false })
    assert.strictEqual(input.cursorCol, 3)
  })

  it('handleKey 应处?Ctrl+U (删除到行?', () => {
    const input = new InputBox()
    input.setText('abcdef')
    input.cursorCol = 3
    input.handleKey({ name: 'u', ctrl: true, meta: false, shift: false })
    assert.strictEqual(input.getText(), 'def')
    assert.strictEqual(input.cursorCol, 0)
  })

  it('handleKey 应处?Ctrl+K (删除到行?', () => {
    const input = new InputBox()
    input.setText('abcdef')
    input.cursorCol = 3
    input.handleKey({ name: 'k', ctrl: true, meta: false, shift: false })
    assert.strictEqual(input.getText(), 'abc')
    assert.strictEqual(input.cursorCol, 3)
  })

  it('handleKey 应处?Ctrl+W (删除前一个单?', () => {
    const input = new InputBox()
    input.setText('hello world')
    input.cursorCol = 11
    input.handleKey({ name: 'w', ctrl: true, meta: false, shift: false })
    assert.strictEqual(input.getText(), 'hello ')
    assert.strictEqual(input.cursorCol, 6)
  })

  it('handleKey 应处理换?(Shift+Enter)', () => {
    const input = new InputBox()
    input.setText('abc')
    input.cursorCol = 3
    let submitted = false
    input.onSubmit = () => { submitted = true }
    input.handleKey({ name: 'return', ctrl: false, meta: false, shift: true })
    assert.strictEqual(input.getText(), 'abc\n')
    assert.strictEqual(submitted, false)
  })

  it('handleKey 应触发提?(Enter)', () => {
    const input = new InputBox()
    input.setText('hello')
    let submitted = null
    input.onSubmit = (text) => { submitted = text }
    input.handleKey({ name: 'return', ctrl: false, meta: false, shift: false })
    assert.strictEqual(submitted, 'hello')
  })
})

describe('FileReference', () => {
  it('detect 应检?@-mention', () => {
    const ref = new FileReference('/tmp')
    const result = ref.detect('hello @src/test.mjs', 19)
    assert.strictEqual(result.found, true)
    assert.strictEqual(result.query, 'src/test.mjs')
    assert.strictEqual(result.start, 6)
  })

  it('detect 在无 @ 时返?null', () => {
    const ref = new FileReference('/tmp')
    const result = ref.detect('hello world', 11)
    assert.strictEqual(result, null)
  })

  it('detect 在单词中间不触发', () => {
    const ref = new FileReference('/tmp')
    const result = ref.detect('foo@bar', 7)
    assert.strictEqual(result, null)
  })

  it('_fuzzyScore 应正确评', () => {
    const ref = new FileReference('/tmp')
    // 完全匹配
    assert.ok(ref._fuzzyScore('test', 'test', 'test') >= 90)
    // 前缀匹配
    assert.ok(ref._fuzzyScore('tes', 'test.ts', 'test.ts') >= 80)
    // 部分匹配
    assert.ok(ref._fuzzyScore('ts', 'test.ts', 'test.ts') > 0)
    // 不匹
    assert.strictEqual(ref._fuzzyScore('xyz', 'test.ts', 'test.ts'), 0)
  })
})

describe('ShellExecutor', () => {
  it('isShellCommand 应检?! 前缀', () => {
    const shell = new ShellExecutor('/tmp')
    assert.strictEqual(shell.isShellCommand('!ls'), true)
    assert.strictEqual(shell.isShellCommand('ls'), false)
    assert.strictEqual(shell.isShellCommand('  !ls'), true)
  })

  it('extractCommand 应提取命', () => {
    const shell = new ShellExecutor('/tmp')
    assert.strictEqual(shell.extractCommand('!ls -la'), 'ls -la')
    assert.strictEqual(shell.extractCommand('  !echo hello'), 'echo hello')
  })

  it('execute 应执行命', async () => {
    const shell = new ShellExecutor('/tmp')
    const result = await shell.execute('echo hello')
    assert.strictEqual(result.stdout.trim(), 'hello')
    assert.strictEqual(result.exitCode, 0)
  })
})

describe('ShellExecutor command boundaries', () => {
  it('bounds output and reports truncation metadata', async () => {
    const shell = new ShellExecutor('/tmp', { maxOutputBytes: 1024, timeoutMs: 5000 })
    const result = await shell.execute('node -e "process.stdout.write(\'x\'.repeat(4096))"')

    assert.strictEqual(result.exitCode, -1)
    assert.strictEqual(result.outputTruncated, true)
    assert.strictEqual(result.outputBytes, 1024)
    assert.strictEqual(result.maxOutputBytes, 1024)
    assert.ok(result.stdout.length <= 1024)
    assert.match(shell.formatOutput(result), /Output truncated/)
  })

  it('returns timeout metadata after process close', async () => {
    const shell = new ShellExecutor('/tmp', { timeoutMs: 50 })
    const result = await shell.execute('node -e "setTimeout(() => {}, 5000)"')

    assert.strictEqual(result.exitCode, -1)
    assert.strictEqual(result.timedOut, true)
    assert.strictEqual(shell.currentProcess, null)
  })

  it('interrupt stops the current process and preserves metadata', async () => {
    const shell = new ShellExecutor('/tmp', { timeoutMs: 5000 })
    const running = shell.execute('node -e "setTimeout(() => {}, 5000)"')
    await new Promise(resolve => setTimeout(resolve, 25))

    assert.strictEqual(shell.interrupt(), true)
    const result = await running

    assert.strictEqual(result.exitCode, -1)
    assert.strictEqual(result.interrupted, true)
    assert.strictEqual(shell.currentProcess, null)
  })

  it('rejects invalid command strings before spawning', async () => {
    const shell = new ShellExecutor('/tmp')

    const empty = await shell.execute('')
    const nul = await shell.execute('echo ok\0echo bad')

    assert.strictEqual(empty.invalidCommand, true)
    assert.strictEqual(nul.invalidCommand, true)
    assert.strictEqual(MAX_TUI_SHELL_OUTPUT_BYTES, 1024 * 1024)
  })
})

describe('SlashCommands', () => {
  it('parse 应解析斜杠命', () => {
    const slash = new SlashCommands()
    const result = slash.parse('/help')
    assert.strictEqual(result.isCommand, true)
    assert.strictEqual(result.command, 'help')
    assert.strictEqual(result.args, '')
    assert.strictEqual(result.found, true)
  })

  it('parse 应解析带参数的命', () => {
    const slash = new SlashCommands()
    const result = slash.parse('/model deepseek')
    assert.strictEqual(result.isCommand, true)
    assert.strictEqual(result.command, 'model')
    assert.strictEqual(result.args, 'deepseek')
  })

  it('parse 非斜杠命令返?null', () => {
    const slash = new SlashCommands()
    const result = slash.parse('hello')
    assert.strictEqual(result, null)
  })

  it('getSuggestions 应返回匹配的命令', () => {
    const slash = new SlashCommands()
    const suggestions = slash.getSuggestions('he')
    assert.ok(suggestions.length > 0)
    assert.ok(suggestions.some(s => s.name === 'help'))
  })

  it('register 应注册命令和别名', () => {
    const slash = new SlashCommands()
    slash.register('test', 'Test command', () => {}, ['t'])
    const result = slash.parse('/t')
    assert.strictEqual(result.found, true)
    assert.strictEqual(result.command, 'test')
  })
})

describe('TUIConfig', () => {
  it('get 应返回默认', () => {
    const config = new TUIConfig()
    assert.strictEqual(config.get('tui.scroll_speed', 3), 3)
    assert.strictEqual(config.get('nonexistent', 'default'), 'default')
  })

  it('set 应设置配置', () => {
    const config = new TUIConfig()
    config.set('tui.scroll_speed', 5)
    assert.strictEqual(config.get('tui.scroll_speed'), 5)
  })

  it('set 应创建嵌套路', () => {
    const config = new TUIConfig()
    config.set('a.b.c', 'value')
    assert.strictEqual(config.get('a.b.c'), 'value')
  })

  it('getScrollAmount 应根据加速计算滚动量', () => {
    const config = new TUIConfig()
    // 快速滚?(3x)
    assert.strictEqual(config.getScrollAmount(3, 30), 9)
    // 中速滚?(2x)
    assert.strictEqual(config.getScrollAmount(3, 80), 6)
    // 正常滚动 (1x)
    assert.strictEqual(config.getScrollAmount(3, 150), 3)
  })
})
