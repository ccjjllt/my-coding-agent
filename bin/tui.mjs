#!/usr/bin/env node
// ============================================================
// Chovy Code TUI entrypoint
// ============================================================

import { TUIApp, Style } from '../src/tui/index.mjs'
import { loadConfig } from '../src/config/index.mjs'
import { TUIRuntime, TUI_VERSION, loadTUIEnv, parseTUIArgs, providerSetupMessage, renderTUIEntrypointHelp } from '../src/tui/runtime/TUIRuntime.mjs'
import { TUICommandHandler } from '../src/tui/commands/TUICommandHandler.mjs'

async function main() {
  const args = parseTUIArgs(process.argv.slice(2))
  if (args.help) {
    console.log(renderTUIEntrypointHelp(args.cwd))
    return
  }
  loadTUIEnv(args.cwd)
  const config = await loadConfig({ cwd: args.cwd })

  const probeRuntime = new TUIRuntime({ cwd: args.cwd, config, args, app: null })
  if (!probeRuntime.hasProvider()) {
    console.log(Style.TEXT_DANGER + 'No API key configured. Set an API key in .env or pass --model for a configured provider.' + Style.RESET)
    console.log(providerSetupMessage())
    process.exit(1)
  }

  const app = new TUIApp({
    cwd: args.cwd,
    model: probeRuntime.resolved.model,
    provider: probeRuntime.resolved.provider,
    mode: probeRuntime.currentMode,
    permissionMode: probeRuntime.permissionMode,
    version: TUI_VERSION,
  })
  const runtime = new TUIRuntime({ cwd: args.cwd, config, args, app })
  runtime.startSession()
  app.setSession(runtime.currentSession.id)

  const commands = new TUICommandHandler(runtime)
  runtime.subscribeRuntimeEvents()

  app.on('submit', ({ text }) => runtime.handleSubmit(text))
  app.on('command', payload => commands.handle(payload))
  app.on('exit', async () => {
    await runtime.close()
    app.stop()
    process.exit(0)
  })

  process.on('SIGINT', () => app.emit('exit'))
  process.on('SIGTERM', () => app.emit('exit'))
  process.on('exit', () => {
    try { runtime.persist() } catch {}
    app.stop()
  })
  process.on('uncaughtException', (err) => {
    console.error(Style.TEXT_DANGER + `Uncaught: ${err.message}` + Style.RESET)
    try { runtime.persist() } catch {}
    app.stop()
    process.exit(1)
  })

  runtime.updateRuntimeStatus()
  runtime.getEngine()
  await runtime.startControlServer()
  app.start()
}

main().catch((err) => {
  console.error(Style.TEXT_DANGER + `Fatal: ${err.message}` + Style.RESET)
  process.exit(1)
})
