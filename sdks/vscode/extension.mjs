import * as vscode from 'vscode'
import { createVscodeBridge } from '../../src/ide/VscodeBridge.mjs'

const bridge = createVscodeBridge({ vscode })

export async function activate(context) {
  await bridge.activate(context)
}

export function deactivate() {}

