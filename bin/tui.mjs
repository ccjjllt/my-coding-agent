#!/usr/bin/env node
// ============================================================
// Chovy Code TUI entrypoint
//
// Loads the esbuild output at dist/tui/index.mjs (React/Ink layer).
// If the build output is missing, run a one-shot local build so
// `node bin/tui.mjs` works from a fresh checkout.
// ============================================================

import { existsSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import { spawnSync } from 'child_process'
import { loadConfig } from '../src/config/index.mjs'
import {
  parseTUIArgs, loadTUIEnv, providerSetupMessage,
  resolveWorkMode,
} from '../src/tui/runtime/TUIRuntime.mjs'
import { consumeEarlyInput, startCapturingEarlyInput, stopCapturingEarlyInput } from '../src/tui/runtime/TUIEarlyInput.mjs'
import { createTUIShutdown, resetTerminal } from '../src/tui/runtime/TUIShutdown.mjs'
import { Style } from '../src/tui/core/styled.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const distEntry = resolve(__dirname, '..', 'dist', 'tui', 'index.mjs')

// Ensure the bundled React TUI exists.
function ensureBuiltDist() {
  if (existsSync(distEntry)) return
  const buildScript = resolve(__dirname, '..', 'scripts', 'build-tui.mjs')
  const r = spawnSync(process.execPath, [buildScript], { stdio: 'inherit' })
  if (r.status !== 0) {
    stopCapturingEarlyInput({ restoreRawMode: true })
    console.error(Style.TEXT_DANGER + 'TUI build failed. Run `npm run build` manually.' + Style.RESET)
    process.exit(1)
  }
}

async function main() {
  const args = parseTUIArgs(process.argv.slice(2))
  if (args.help) {
    // Reuse the runtime help renderer without importing the React bundle.
    const { renderTUIEntrypointHelp } = await import('../src/tui/runtime/TUIRuntime.mjs')
    console.log(renderTUIEntrypointHelp(args.cwd))
    return
  }

  startCapturingEarlyInput()
  loadTUIEnv(args.cwd)
  const config = await loadConfig({ cwd: args.cwd })

  // Resolve provider/model with the same runtime logic used by the engine.
  const { resolveProvider, findConfiguredProvider } = await import('../src/services/providers.mjs')
  const { getModeRegistry } = await import('../src/modes/index.mjs')
  const { permissionModeFromString } = await import('../src/permissions/PermissionMode.mjs')

  const modeRegistry = getModeRegistry()
  const currentMode = resolveWorkMode(args.mode || config.default_agent || 'build', modeRegistry)
  const permissionMode = permissionModeFromString(args.permission || config.permissionMode || 'default')
  const resolved = args.model || config.model
    ? resolveProvider(args.model || config.model, config)
    : findConfiguredProvider(config)

  if (!resolved) {
    stopCapturingEarlyInput({ restoreRawMode: true })
    console.log(Style.TEXT_DANGER + 'No API key configured. Set an API key in .env or pass --model for a configured provider.' + Style.RESET)
    console.log(providerSetupMessage())
    process.exit(1)
  }

  ensureBuiltDist()
  // Windows absolute paths must be imported through file:// URLs.
  const { startTUI, applyTheme } = await import(pathToFileURL(distEntry).href)
  applyTheme(config.theme || 'terminal')

  const { PRODUCT_VERSION } = await import('../src/version.mjs')
  const initialInput = consumeEarlyInput()
  const instance = startTUI({
    cwd: args.cwd,
    initialInput,
    model: resolved.model,
    provider: resolved.provider,
    resolved,
    config,
    args: {
      ...args,
      mode: currentMode,
      permission: permissionMode,
      model: args.model || config.model || resolved.model,
    },
    mode: currentMode,
    permissionMode,
    version: PRODUCT_VERSION,
  })

  const shutdown = createTUIShutdown({ instance })
  const exitFromSignal = (exitCode, signal) => {
    if (shutdown.isShuttingDown()) process.exit(exitCode)
    void shutdown.shutdown(exitCode, {
      finalMessage: signal === 'SIGTERM' ? 'Chovy TUI terminated.' : '',
    })
  }

  process.once('SIGINT', () => exitFromSignal(0, 'SIGINT'))
  process.once('SIGTERM', () => exitFromSignal(143, 'SIGTERM'))
  process.once('uncaughtException', (err) => {
    void shutdown.shutdown(1, {
      finalMessage: Style.TEXT_DANGER + `Uncaught: ${err.message}` + Style.RESET,
    })
  })
  process.once('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? reason.message : String(reason)
    void shutdown.shutdown(1, {
      finalMessage: Style.TEXT_DANGER + `Unhandled rejection: ${message}` + Style.RESET,
    })
  })
}

main().catch((err) => {
  stopCapturingEarlyInput({ restoreRawMode: true })
  resetTerminal()
  console.error(Style.TEXT_DANGER + `Fatal: ${err.message}` + Style.RESET)
  process.exit(1)
})
