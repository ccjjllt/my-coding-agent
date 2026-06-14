import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHOVY_VSCODE_COMMANDS,
  CHOVY_VSCODE_PORT_ENV,
  CHOVY_VSCODE_TERMINAL_NAME,
  createVscodeBridge,
  terminalPort,
} from './VscodeBridge.mjs'

test('createVscodeBridge registers VS Code commands on activation', async () => {
  const registered = []
  const bridge = createVscodeBridge({
    vscode: fakeVscode({ registered }),
  })
  const context = { subscriptions: [] }

  await bridge.activate(context)

  assert.deepEqual(registered.map(item => item.command), Object.values(CHOVY_VSCODE_COMMANDS))
  assert.equal(context.subscriptions.length, 3)
})

test('openTerminal reuses an existing Chovy terminal by default', async () => {
  const existing = fakeTerminal({ name: CHOVY_VSCODE_TERMINAL_NAME })
  const vscode = fakeVscode({ terminals: [existing] })
  const bridge = createVscodeBridge({ vscode })

  const result = await bridge.openTerminal()

  assert.equal(result.reused, true)
  assert.equal(result.terminal, existing)
  assert.equal(existing.shown, 1)
  assert.equal(vscode.window.created.length, 0)
})

test('openTerminal creates a ported Chovy terminal and appends active file context after probing', async () => {
  const appended = []
  const probed = []
  const vscode = fakeVscode({
    activeTextEditor: fakeEditor({ relativePath: 'src/app.mjs', selection: { startLine: 2, endLine: 4 } }),
  })
  const bridge = createVscodeBridge({
    vscode,
    chovyCommand: 'node bin/tui.mjs',
    portChooser: () => 27654,
    probe: async ({ port }) => {
      probed.push(port)
      return { ok: true }
    },
    append: async payload => appended.push(payload),
    sleep: async () => {},
  })

  const result = await bridge.openTerminal({ forceNew: true })
  const terminal = vscode.window.created[0]

  assert.equal(result.connected, true)
  assert.equal(result.appended, true)
  assert.equal(result.fileRef, '@src/app.mjs#L3-L5')
  assert.equal(terminal.sent[0], 'node bin/tui.mjs --port 27654')
  assert.equal(terminal.creationOptions.env[CHOVY_VSCODE_PORT_ENV], '27654')
  assert.deepEqual(probed, [27654])
  assert.deepEqual(appended, [{ port: 27654, text: 'In @src/app.mjs#L3-L5' }])
})

test('openTerminal still opens when no active workspace file exists', async () => {
  const vscode = fakeVscode()
  const bridge = createVscodeBridge({
    vscode,
    portChooser: () => 30000,
    sleep: async () => {},
  })

  const result = await bridge.openTerminal({ forceNew: true })

  assert.equal(result.connected, false)
  assert.equal(result.appended, false)
  assert.equal(vscode.window.created[0].sent[0], 'chovy --port 30000')
})

test('addFilepathToTerminal appends through the HTTP bridge when the Chovy port is available', async () => {
  const appended = []
  const terminal = fakeTerminal({ name: CHOVY_VSCODE_TERMINAL_NAME, port: 27654 })
  const vscode = fakeVscode({
    activeTerminal: terminal,
    activeTextEditor: fakeEditor({ relativePath: 'src/app.mjs', selection: { startLine: 9, endLine: 9 } }),
  })
  const bridge = createVscodeBridge({
    vscode,
    append: async payload => appended.push(payload),
  })

  const result = await bridge.addFilepathToTerminal()

  assert.deepEqual(result, { appended: true, via: 'http', port: 27654, fileRef: '@src/app.mjs#L10' })
  assert.deepEqual(appended, [{ port: 27654, text: '@src/app.mjs#L10' }])
  assert.equal(terminal.sent.length, 0)
})

test('addFilepathToTerminal falls back to terminal text when the Chovy port is unavailable', async () => {
  const terminal = fakeTerminal({ name: CHOVY_VSCODE_TERMINAL_NAME })
  const vscode = fakeVscode({
    activeTerminal: terminal,
    activeTextEditor: fakeEditor({ relativePath: 'README.md' }),
  })
  const bridge = createVscodeBridge({ vscode })

  const result = await bridge.addFilepathToTerminal()

  assert.deepEqual(result, { appended: true, via: 'terminal', fileRef: '@README.md' })
  assert.deepEqual(terminal.sent, [{ text: '@README.md', addNewLine: false }])
})

test('activeFileReference returns null for editors outside a workspace', () => {
  const vscode = fakeVscode({
    activeTextEditor: fakeEditor({ relativePath: 'loose.txt', inWorkspace: false }),
  })
  const bridge = createVscodeBridge({ vscode })

  assert.equal(bridge.activeFileReference(), null)
})

test('terminalPort reads the VS Code creation env safely', () => {
  assert.equal(terminalPort(fakeTerminal({ name: CHOVY_VSCODE_TERMINAL_NAME, port: 27654 })), 27654)
  assert.equal(terminalPort(fakeTerminal({ name: CHOVY_VSCODE_TERMINAL_NAME, port: 'bad' })), null)
  assert.equal(terminalPort(null), null)
})

function fakeVscode({ terminals = [], activeTerminal = null, activeTextEditor = null, registered = [] } = {}) {
  const created = []
  return {
    ViewColumn: { Beside: 2 },
    commands: {
      registerCommand(command, handler) {
        const disposable = { command, handler, dispose() {} }
        registered.push(disposable)
        return disposable
      },
    },
    window: {
      terminals,
      activeTerminal,
      activeTextEditor,
      created,
      createTerminal(options) {
        const terminal = fakeTerminal({ name: options.name, port: options.env?.[CHOVY_VSCODE_PORT_ENV] })
        terminal.creationOptions = options
        created.push(terminal)
        terminals.push(terminal)
        return terminal
      },
    },
    workspace: {
      getWorkspaceFolder(uri) {
        return uri.inWorkspace === false ? null : { uri: { fsPath: '/workspace' } }
      },
      asRelativePath(uri) {
        return uri.relativePath
      },
    },
  }
}

function fakeEditor({ relativePath, selection = { isEmpty: true }, inWorkspace = true } = {}) {
  return {
    document: { uri: { relativePath, inWorkspace } },
    selection,
  }
}

function fakeTerminal({ name, port } = {}) {
  return {
    name,
    creationOptions: port === undefined ? {} : { env: { [CHOVY_VSCODE_PORT_ENV]: String(port) } },
    sent: [],
    shown: 0,
    show() {
      this.shown++
    },
    sendText(text, addNewLine) {
      if (addNewLine === undefined) this.sent.push(text)
      else this.sent.push({ text, addNewLine })
    },
  }
}

