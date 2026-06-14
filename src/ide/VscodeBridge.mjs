// ============================================================
// VS Code bridge adapter without a hard dependency on vscode
// ============================================================

import { appendPrompt, chooseControlPort, formatEditorFileReference, probeTUI } from './EditorBridge.mjs'

export const CHOVY_VSCODE_TERMINAL_NAME = 'Chovy Code'
export const CHOVY_VSCODE_PORT_ENV = '_EXTENSION_CHOVY_PORT'
export const CHOVY_VSCODE_CALLER_ENV = 'CHOVY_CALLER'

export const CHOVY_VSCODE_COMMANDS = {
  openTerminal: 'chovy.openTerminal',
  openNewTerminal: 'chovy.openNewTerminal',
  addFilepathToTerminal: 'chovy.addFilepathToTerminal',
}

export function createVscodeBridge({
  vscode,
  chovyCommand = 'chovy',
  terminalName = CHOVY_VSCODE_TERMINAL_NAME,
  portChooser = chooseControlPort,
  probe = probeTUI,
  append = appendPrompt,
  sleep = delay,
  probeAttempts = 10,
  probeDelayMs = 200,
} = {}) {
  if (!vscode) throw new Error('vscode API facade is required')

  async function activate(context) {
    const disposables = [
      vscode.commands.registerCommand(CHOVY_VSCODE_COMMANDS.openTerminal, () => openTerminal()),
      vscode.commands.registerCommand(CHOVY_VSCODE_COMMANDS.openNewTerminal, () => openTerminal({ forceNew: true })),
      vscode.commands.registerCommand(CHOVY_VSCODE_COMMANDS.addFilepathToTerminal, () => addFilepathToTerminal()),
    ]
    context?.subscriptions?.push?.(...disposables)
    return disposables
  }

  async function openTerminal({ forceNew = false } = {}) {
    if (!forceNew) {
      const existing = findChovyTerminal()
      if (existing) {
        existing.show()
        return { terminal: existing, reused: true, port: terminalPort(existing), connected: false, appended: false }
      }
    }

    const port = portChooser()
    const terminal = vscode.window.createTerminal({
      name: terminalName,
      location: {
        viewColumn: vscode.ViewColumn?.Beside,
        preserveFocus: false,
      },
      env: {
        [CHOVY_VSCODE_PORT_ENV]: String(port),
        [CHOVY_VSCODE_CALLER_ENV]: 'vscode',
      },
    })

    terminal.show()
    terminal.sendText(`${chovyCommand} --port ${port}`)

    const fileRef = activeFileReference()
    if (!fileRef) return { terminal, reused: false, port, connected: false, appended: false }

    const connected = await waitForTUI(port)
    if (!connected) return { terminal, reused: false, port, connected: false, appended: false }

    await append({ port, text: `In ${fileRef}` })
    terminal.show()
    return { terminal, reused: false, port, connected: true, appended: true, fileRef }
  }

  async function addFilepathToTerminal() {
    const fileRef = activeFileReference()
    if (!fileRef) return { appended: false, reason: 'no-active-file' }

    const terminal = vscode.window.activeTerminal
    if (!terminal) return { appended: false, reason: 'no-active-terminal', fileRef }
    if (terminal.name !== terminalName) return { appended: false, reason: 'not-chovy-terminal', fileRef }

    const port = terminalPort(terminal)
    if (port) {
      await append({ port, text: fileRef })
      terminal.show()
      return { appended: true, via: 'http', port, fileRef }
    }

    terminal.sendText(fileRef, false)
    terminal.show()
    return { appended: true, via: 'terminal', fileRef }
  }

  function activeFileReference() {
    const editor = vscode.window.activeTextEditor
    if (!editor) return null
    const document = editor.document
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri)
    if (!workspaceFolder) return null
    return formatEditorFileReference(vscode.workspace.asRelativePath(document.uri), editor.selection)
  }

  async function waitForTUI(port) {
    for (let attempt = 0; attempt < probeAttempts; attempt++) {
      await sleep(probeDelayMs)
      try {
        await probe({ port })
        return true
      } catch {}
    }
    return false
  }

  function findChovyTerminal() {
    return (vscode.window.terminals || []).find(terminal => terminal.name === terminalName) || null
  }

  return {
    activate,
    openTerminal,
    addFilepathToTerminal,
    activeFileReference,
    waitForTUI,
  }
}

export function terminalPort(terminal) {
  const env = terminal?.creationOptions?.env || terminal?.options?.env || {}
  const value = Number(env[CHOVY_VSCODE_PORT_ENV])
  return Number.isInteger(value) && value > 0 && value <= 65535 ? value : null
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

