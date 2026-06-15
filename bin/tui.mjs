#!/usr/bin/env node
// ============================================================
// Chovy Code TUI entrypoint
//
// 加载 esbuild 编译产物 dist/tui/index.mjs（React/Ink 渲染层）。
// 产物由 `npm run build`（scripts/build-tui.mjs）从 src/tui/react/*.tsx 生成。
// 若产物缺失，自动触发一次构建（保证 `node bin/tui.mjs` 开箱即用）。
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
import { Style } from '../src/tui/core/styled.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const distEntry = resolve(__dirname, '..', 'dist', 'tui', 'index.mjs')

// 确保编译产物存在（开箱即用）
if (!existsSync(distEntry)) {
  const buildScript = resolve(__dirname, '..', 'scripts', 'build-tui.mjs')
  const r = spawnSync(process.execPath, [buildScript], { stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(Style.TEXT_DANGER + 'TUI build failed. Run `npm run build` manually.' + Style.RESET)
    process.exit(1)
  }
}

// 动态 import 产物（Windows 绝对路径须转 file:// URL）
const { startTUI, applyTheme } = await import(pathToFileURL(distEntry).href)

async function main() {
  const args = parseTUIArgs(process.argv.slice(2))
  if (args.help) {
    // 复用运行时层的 help 渲染
    const { renderTUIEntrypointHelp } = await import('../src/tui/runtime/TUIRuntime.mjs')
    console.log(renderTUIEntrypointHelp(args.cwd))
    return
  }
  loadTUIEnv(args.cwd)
  const config = await loadConfig({ cwd: args.cwd })

  // 解析 provider（复用运行时层逻辑）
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
    console.log(Style.TEXT_DANGER + 'No API key configured. Set an API key in .env or pass --model for a configured provider.' + Style.RESET)
    console.log(providerSetupMessage())
    process.exit(1)
  }

  // 应用主题（与旧 TUI 一致）
  applyTheme(config.theme || 'terminal')

  // 启动 React/Ink TUI（引擎装配在 useChovyEngine hook 内完成）
  const { PRODUCT_VERSION } = await import('../src/version.mjs')
  const instance = startTUI({
    cwd: args.cwd,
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

  // 优雅退出
  const cleanup = () => {
    try { instance.unmount?.() } catch {}
  }
  process.on('SIGINT', () => { cleanup(); process.exit(0) })
  process.on('SIGTERM', () => { cleanup(); process.exit(0) })
  process.on('uncaughtException', (err) => {
    console.error(Style.TEXT_DANGER + `Uncaught: ${err.message}` + Style.RESET)
    cleanup()
    process.exit(1)
  })
}

main().catch((err) => {
  console.error(Style.TEXT_DANGER + `Fatal: ${err.message}` + Style.RESET)
  process.exit(1)
})
