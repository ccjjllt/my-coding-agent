#!/usr/bin/env node
// ============================================================
// Chovy Code — 主入口（完整启动流程）
// ============================================================

import { Command } from 'commander'
import { resolve } from 'path'
import { existsSync, readFileSync } from 'fs'
import { assembleToolPool, getAllTools } from '../src/tools/index.mjs'
import { getModeRegistry } from '../src/modes/index.mjs'
import { QueryEngine } from '../src/query/QueryEngine.mjs'
import { ConversationStore } from '../src/services/conversation-store.mjs'
import { SessionRuntimeBridge } from '../src/session/SessionRuntimeBridge.mjs'
import { REPL } from '../src/services/repl.mjs'
import { PROVIDERS, resolveProvider, findConfiguredProvider } from '../src/services/providers.mjs'
import { PermissionContext } from '../src/services/permission.mjs'
import { loadConfig } from '../src/config/index.mjs'
import { setup, printStartupInfo } from '../src/setup/index.mjs'
import { c } from '../src/utils/ansi.mjs'

const VERSION = '2.0.0'

/**
 * 加载 .env 文件
 */
function loadEnv() {
  const envPath = resolve(process.cwd(), '.env')
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf-8').split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      const i = t.indexOf('=')
      if (i > 0) {
        const k = t.slice(0, i).trim()
        const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '')
        if (v) process.env[k] = v
      }
    }
  }
}

/**
 * 获取 API Key
 */
function getApiKey(model, config = {}) {
  const { provider } = resolveProvider(model, config)
  return provider.options?.apiKey || process.env[provider.apiKeyEnv]
}

/**
 * 解析提供商（带 setup 集成）
 */
function resolveProviderWithSetup(options, config = {}) {
  let resolved

  if (options.model) {
    resolved = resolveProvider(options.model, config)
    const apiKey = options.apiKey || getApiKey(options.model, config)
    if (!apiKey) {
      console.log(c.red(`\nMissing ${resolved.provider.apiKeyEnv}\n`))
      process.exit(1)
    }
    resolved.provider.options = { ...(resolved.provider.options || {}), apiKey }
    process.env[resolved.provider.apiKeyEnv] = apiKey
  } else {
    resolved = config.model ? resolveProvider(config.model, config) : findConfiguredProvider(config)
    if (!resolved) {
      console.log(c.red('\nNo API key found. Configure in .env or use -m:'))
      for (const [k, p] of Object.entries(PROVIDERS)) {
        console.log(c.gray(`  ${k.padEnd(16)} ${p.apiKeyEnv}`))
      }
      console.log()
      process.exit(1)
    }
  }

  return resolved
}

async function buildRuntimeConfig(options = {}) {
  const cwd = options.cwd || process.cwd()
  const config = await loadConfig({ cwd, configPath: options.config })
  const workMode = options.mode || (['build', 'plan', 'compose'].includes(config.default_agent) ? config.default_agent : 'build')
  const permissionMode = options.permission || config.permissionMode || options.defaultPermissionMode || 'default'
  return {
    ...config,
    cwd,
    model: options.model || config.model,
    permissionMode,
    workMode,
    customSystemPrompt: options.prompt || config.prompt,
  }
}

function resolveWorkMode(modeName = 'build') {
  const registry = getModeRegistry()
  const mode = registry.get(modeName)
  if (!mode) {
    console.log(c.red(`\nUnknown mode: ${modeName}\n`))
    console.log(c.gray(`Available modes: ${registry.listPrimary().map(m => m.name).join(', ')}\n`))
    process.exit(1)
  }
  return mode.name
}

/**
 * 启动交互式聊天
 */
async function startChat(options) {
  loadEnv()
  const config = await buildRuntimeConfig(options)

  // 运行 setup
  const result = await setup({
    cwd: config.cwd,
    permissionMode: config.permissionMode,
    model: config.model,
    providerKey: config.providerKey,
    enableWatcher: !options.noWatcher,
  })

  if (!result.ok) {
    console.log(c.red('\nSetup failed:'))
    for (const err of result.errors) {
      console.log(c.red(`  ✗ ${err}`))
    }
    process.exit(1)
  }

  // 解析提供商
  const resolved = resolveProviderWithSetup({ ...options, model: config.model }, config)

  // 打印启动信息
  printStartupInfo({ ...result, provider: resolved })

  // 创建工具和权限上下文
  const workMode = resolveWorkMode(config.workMode)
  const baseTools = getAllTools()
  const tools = assembleToolPool({ baseTools, mode: workMode, permissionRules: config.permission })
  const permissionCtx = new PermissionContext(config.permissionMode, {
    permission: config.permission,
    cwd: config.cwd,
  })

  // 创建 REPL
  const repl = new REPL({
    tools,
    baseTools,
    mode: workMode,
    cwd: config.cwd,
    model: resolved.model,
    providerKey: resolved.providerKey,
    provider: resolved.provider,
    workMode,
    permissionCtx,
    customSystemPrompt: config.customSystemPrompt,
    session: result.session,
    sessionOptions: {
      continueLast: !!options.continue,
      sessionId: options.session,
      fork: !!options.fork,
    },
  })

  await repl.start()
}

/**
 * 单次执行
 */
async function runOnce(prompt, options) {
  loadEnv()
  const config = await buildRuntimeConfig({ ...options, defaultPermissionMode: 'bypass' })

  // 运行 setup
  const result = await setup({
    cwd: config.cwd,
    permissionMode: config.permissionMode,
    model: config.model,
    enableWatcher: false,
  })

  if (!result.ok) {
    console.log(c.red('Setup failed: ' + result.errors.join(', ')))
    process.exit(1)
  }

  // 解析提供商
  const resolved = resolveProviderWithSetup({ ...options, model: config.model }, config)

  // 创建引擎
  const workMode = resolveWorkMode(config.workMode)
  const baseTools = getAllTools()
  const engine = new QueryEngine({
    tools: assembleToolPool({ baseTools, mode: workMode, permissionRules: config.permission }),
    cwd: config.cwd,
    model: resolved.model,
    providerKey: resolved.providerKey,
    provider: resolved.provider,
    workMode,
    permissionCtx: new PermissionContext(config.permissionMode, {
      permission: config.permission,
      cwd: config.cwd,
    }),
  })

  console.log(c.gray(`[${resolved.provider.name} / ${resolved.model} / ${workMode}]\n`))

  for await (const event of engine.submitMessage(prompt)) {
    switch (event.type) {
      case 'text_delta': process.stdout.write(event.data.text); break
      case 'tool_use_start': console.log(c.yellow(`\n⚡ ${event.data.name}`)); break
      case 'tool_result': console.log(c.gray(`  ✓`)); break
    }
  }

  const s = engine.getStats()
  const u = engine.getTokenUsage()
  console.log(c.gray(`\n  ⤷ in:${fmtTk(s.totalInputTokens)} · out:${fmtTk(s.totalOutputTokens)} · ctx:${u.percent}%\n`))
}

/**
 * 格式化 token 数量
 */
function fmtTk(n) {
  if (!n) return '0'
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k'
  return String(n)
}

// ─────────────────────────────────────────────
// CLI 定义
// ─────────────────────────────────────────────

const program = new Command()
program
  .name('agent')
  .description(`Chovy Code — ${Object.values(PROVIDERS).map(p => p.name).join(' / ')}`)
  .version(VERSION)

program
  .command('chat')
  .description('Start interactive chat')
  .option('-k, --api-key <key>', 'API Key')
  .option('-m, --model <model>', 'Model or provider')
  .option('-p, --permission <mode>', 'Permission mode')
  .option('--mode <mode>', 'Work mode: build, plan, or compose')
  .option('-c, --cwd <dir>', 'Working directory', process.cwd())
  .option('--prompt <text>', 'Custom system prompt')
  .option('--continue', 'Continue latest session for the working directory')
  .option('-s, --session <id>', 'Resume a specific session')
  .option('--fork', 'Fork the resumed session before continuing')
  .option('--no-watcher', 'Disable file watcher')
  .option('--config <path>', 'Explicit config file')
  .action(startChat)

program
  .command('run <prompt>')
  .description('Single execution')
  .option('-k, --api-key <key>', 'API Key')
  .option('-m, --model <model>', 'Model or provider')
  .option('-p, --permission <mode>', 'Permission')
  .option('--mode <mode>', 'Work mode: build, plan, or compose')
  .option('-c, --cwd <dir>', 'Working directory', process.cwd())
  .option('--config <path>', 'Explicit config file')
  .action(runOnce)

program
  .command('providers')
  .description('List providers')
  .action(() => {
    console.log(c.cyan(c.bold('\nProviders:\n')))
    for (const [k, p] of Object.entries(PROVIDERS)) {
      const h = !!process.env[p.apiKeyEnv]
      console.log(`${h ? c.green('✓') : c.red('✗')} ${c.bold(p.name)}`)
      console.log(c.gray(`  ${k}  ${p.protocol}  ${p.baseUrl}  ctx:${p.contextWindow || 120000}\n`))
    }
  })


program
  .command('sessions')
  .description('Manage persisted sessions')
  .option('-l, --list', 'List sessions')
  .option('-n, --max-count <n>', 'Maximum sessions to show', '20')
  .option('--format <format>', 'Output format: table or json', 'table')
  .option('--export <id>', 'Export a session as JSON')
  .option('--import <path>', 'Import a session JSON file')
  .option('--out <path>', 'Export output path')
  .action(async (opts) => {
    const bridge = new SessionRuntimeBridge({ cwd: process.cwd() })
    try {
      if (opts.import) {
        const session = await bridge.manager.importFromFile(opts.import)
        console.log(session.id)
        return
      }
      if (opts.export) {
        const out = await bridge.manager.exportToFile(opts.export, opts.out)
        if (!out) { console.log(c.red('Session not found')); process.exitCode = 1; return }
        console.log(out)
        return
      }
      if (opts.list || !opts.export) {
        const sessions = bridge.list(Number(opts.maxCount) || 20)
        if (opts.format === 'json') {
          console.log(JSON.stringify(sessions, null, 2))
        } else {
          for (const session of sessions) {
            console.log(
              session.id.slice(0, 20).padEnd(22) +
              session.title.slice(0, 40).padEnd(42) +
              new Date(session.time.updated).toLocaleString()
            )
          }
        }
      }
    } finally {
      bridge.close()
    }
  })

program
  .command('conversations')
  .description('Manage conversations')
  .option('-l, --list', 'List')
  .option('-d, --delete <id>', 'Delete')
  .action(async (opts) => {
    const s = new ConversationStore()
    await s.load()
    if (opts.list) {
      s.list().forEach(c => console.log(`${c.id.slice(0, 16)}  ${c.title}  ${c.messages.length} msgs`))
    }
    if (opts.delete) {
      const conv = s.get(opts.delete) || s.list().find(x => x.id.startsWith(opts.delete))
      if (conv) {
        s.delete(conv.id)
        await s.save()
        console.log('✓')
      }
    }
  })

program.parse()
