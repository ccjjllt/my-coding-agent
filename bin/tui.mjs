#!/usr/bin/env node
// ============================================================
// TUI 入口 — Chovy Code 交互式终端界面
// ============================================================

import { resolve } from 'path'
import { existsSync, readFileSync } from 'fs'
import { TUIApp, Style } from '../src/tui/index.mjs'
import { QueryEngine } from '../src/query/QueryEngine.mjs'
import { assembleToolPool, getAllTools } from '../src/tools/index.mjs'
import { PROVIDERS, resolveProvider, findConfiguredProvider } from '../src/services/providers.mjs'
import { PermissionContext } from '../src/services/permission.mjs'
import { InputProcessor } from '../src/input/index.mjs'
import { SessionRuntimeBridge } from '../src/session/SessionRuntimeBridge.mjs'
import { ShellExecutor } from '../src/tui/ShellExecutor.mjs'
import { getModeRegistry } from '../src/modes/index.mjs'
import { loadConfig } from '../src/config/index.mjs'
import { getEventBus } from '../src/bus/index.mjs'

function renderWorkerStatus(type, data = {}) {
  const label = data.actorId || data.agentType || 'worker'
  if (type === 'start') return `[worker] ${label} started${data.description ? ' - ' + data.description : ''}`
  if (type === 'error') return `[worker] ${label} failed${data.error ? ': ' + data.error : ''}`
  return `[worker] ${label} done${data.toolCalls ? ` tools:${data.toolCalls}` : ''}`
}

function parseArgs(argv) {
  const options = { cwd: process.cwd(), continueLast: false, sessionId: null, fork: false, mode: 'build' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--continue' || arg === '-c') options.continueLast = true
    else if (arg === '--fork') options.fork = true
    else if (arg === '--session' || arg === '-s') options.sessionId = argv[++i]
    else if (arg === '--mode' || arg === '-m') options.mode = argv[++i]
    else if (!arg.startsWith('-')) options.cwd = resolve(arg)
  }
  return options
}

function resolveWorkMode(modeName = 'build') {
  const registry = getModeRegistry()
  if (registry.get(modeName)) return modeName
  console.log(Style.TEXT_WARNING + `Unknown mode "${modeName}", falling back to build.` + Style.RESET)
  return 'build'
}

function messageText(message) {
  return (message.content || [])
    .filter(block => block.type === 'text')
    .map(block => block.text || '')
    .join('')
}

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
 * 主函数
 */
async function main() {
  loadEnv()

  const args = parseArgs(process.argv.slice(2))
  const cwd = args.cwd
  const config = await loadConfig({ cwd })
  const modeRegistry = getModeRegistry()
  const baseTools = getAllTools()
  let currentMode = resolveWorkMode(args.mode)

  // 解析提供商
  let resolved = config.model ? resolveProvider(config.model, config) : findConfiguredProvider(config)
  if (!resolved) {
    console.log(Style.TEXT_DANGER + 'No API key configured. Set one in .env' + Style.RESET)
    process.exit(1)
  }

  // 创建 TUI 应用
  const app = new TUIApp({
    cwd,
    model: resolved.model,
    provider: resolved.provider,
  })

  const inputProcessor = new InputProcessor({ cwd })
  const shell = new ShellExecutor(cwd)
  const sessionBridge = new SessionRuntimeBridge({ cwd })
  let currentSession = sessionBridge.start({
    continueLast: args.continueLast,
    sessionId: args.sessionId,
    fork: args.fork,
    title: `${resolved.provider.name} TUI Session`,
  })

  // 创建 QueryEngine
  let engine = null

  /**
   * 获取或创建 QueryEngine
   */
  function getEngine() {
    if (!engine) {
      engine = new QueryEngine({
        tools: assembleToolPool({ baseTools, mode: currentMode }),
        cwd,
        model: resolved.model,
        providerKey: resolved.providerKey,
        provider: resolved.provider,
        runtimeConfig: config,
        workMode: currentMode,
        permissionCtx: new PermissionContext('bypass'),
      })
      const restored = sessionBridge.loadMessages(currentSession.id)
      if (restored.compactSummary) engine.compactSummary = restored.compactSummary
      if (restored.messages.length) {
        engine.messages.push(...restored.messages)
        for (const message of restored.messages) {
          const text = messageText(message)
          if (text) app.addMessage(message.role, text, { model: resolved.model })
        }
      }
    }
    return engine
  }

  const eventBus = getEventBus()
  const workerUnsubscribers = [
    eventBus.subscribe('coordinator:worker:start', data => app.addMessage('assistant', renderWorkerStatus('start', data))),
    eventBus.subscribe('coordinator:worker:end', data => app.addMessage('assistant', renderWorkerStatus('end', data))),
    eventBus.subscribe('coordinator:worker:error', data => app.addMessage('assistant', renderWorkerStatus('error', data))),
  ]

  function persist() {
    if (!engine) return
    sessionBridge.saveMessages(engine.messages, currentSession.id, {
      compactSummary: engine.compactSummary,
      model: resolved.model,
    })
  }

  // 监听提交事件
  app.on('submit', async ({ text }) => {
    app.showThinking('Processing...')

    try {
      const qe = getEngine()
      const intent = await inputProcessor.parse(text)

      if (intent.type === 'shell') {
        const result = await shell.execute(intent.command)
        const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim() || `(exit code ${result.exitCode})`
        qe.messages.push({
          type: 'user',
          role: 'user',
          content: [{ type: 'text', text: `[Shell command]\n$ ${intent.command}\n\n${output}` }],
        })
        app.hideThinking()
        app.addMessage('assistant', shell.formatOutput(result) || '(no output)', { model: resolved.model })
        persist()
        return
      }

      let response = ''

      const prompt = intent.type === 'prompt' ? intent.content : text
      for await (const event of qe.submitMessage(prompt)) {
        switch (event.type) {
          case 'text_delta':
            response += event.data.text
            break
          case 'tool_use_start':
            app.showThinking(`Using ${event.data.name}...`)
            break
          case 'tool_result':
            app.hideThinking()
            app.showThinking('Processing...')
            break
          case 'turn_complete':
            break
        }
      }

      app.hideThinking()
      if (response) {
        app.addMessage('assistant', response, {
          model: resolved.model,
          tokens: qe.stats.totalInputTokens + qe.stats.totalOutputTokens,
        })
      }
      persist()
    } catch (err) {
      app.hideThinking()
      app.addMessage('assistant', `Error: ${err.message}`)
    }
  })

  // 监听命令事件
  app.on('command', async ({ command, args }) => {
    switch (command) {
      case 'clear':
        app.messageArea.children = []
        app._render()
        if (engine) engine.clear()
        persist()
        break
      case 'new':
        persist()
        currentSession = sessionBridge.start({ title: `${resolved.provider.name} TUI Session` })
        sessionBridge.session = currentSession
        if (engine) engine.clear()
        app.messageArea.children = []
        app.addMessage('assistant', `New session: ${currentSession.id}`)
        break
      case 'sessions': {
        const sessions = sessionBridge.list(20)
        const content = sessions.length
          ? sessions.map(s => `${s.id}  ${s.title}  ${new Date(s.time.updated).toLocaleString()}`).join('\n')
          : 'No saved sessions.'
        app.addMessage('assistant', content)
        break
      }
      case 'resume':
      case 'continue': {
        persist()
        const target = command === 'continue'
          ? sessionBridge.manager.getLatestSession()
          : (args ? sessionBridge.manager.getSession(args.trim()) : null)
        if (!target) {
          app.addMessage('assistant', command === 'continue' ? 'No session to continue.' : 'Usage: /resume <session-id>')
          break
        }
        currentSession = target
        sessionBridge.session = target
        if (engine) {
          engine.clear()
          const restored = sessionBridge.loadMessages(target.id)
          if (restored.compactSummary) engine.compactSummary = restored.compactSummary
          engine.messages.push(...restored.messages)
        }
        app.messageArea.children = []
        app.addMessage('assistant', `Resumed session: ${target.title}`)
        if (engine) {
          for (const message of engine.messages) {
            const text = messageText(message)
            if (text) app.addMessage(message.role, text, { model: resolved.model })
          }
        }
        break
      }
      case 'model':
        if (args) {
          const newResolved = resolveProvider(args)
          if (newResolved) {
            resolved.model = newResolved.model
            resolved.providerKey = newResolved.providerKey
            resolved.provider = newResolved.provider
            engine = null // 重置引擎
            app.addMessage('assistant', `Model changed to ${args}`)
          }
        } else {
          app.addMessage('assistant', `Current model: ${resolved.model}`)
        }
        break
      case 'mode': {
        const name = (args || '').trim()
        if (!name) {
          const modes = modeRegistry.listPrimary()
            .map(mode => `${mode.name === currentMode ? '*' : ' '} ${mode.name.padEnd(8)} ${mode.description}`)
            .join('\n')
          app.addMessage('assistant', `Mode: ${currentMode}\n${modes}`)
          break
        }
        const mode = modeRegistry.get(name)
        if (!mode) {
          app.addMessage('assistant', `Unknown mode: ${name}`)
          break
        }
        currentMode = mode.name
        if (engine) {
          engine.tools = assembleToolPool({ baseTools, mode: currentMode })
          engine.workMode = currentMode
          engine._systemPrompt = null
        }
        app.setStatus([`${resolved.provider.name} / ${resolved.model}`, `mode:${currentMode}`], [`${cwd}`])
        app.addMessage('assistant', `Mode: ${currentMode}`)
        break
      }
      case 'help':
        app.addMessage('assistant', `Available commands:\n  /clear - Clear messages\n  /new - Start a new session\n  /sessions - List saved sessions\n  /resume <id> - Resume a session\n  /continue - Resume the latest session\n  /model [name] - Change model\n  /mode [name] - Switch work mode\n  /help - Show this help`)
        break
      default:
        app.addMessage('assistant', `Unknown command: /${command}`)
    }
  })

  // 监听退出
  app.on('exit', () => {
    for (const unsubscribe of workerUnsubscribers) unsubscribe()
    persist()
    sessionBridge.close()
    if (engine) engine.close()
    app.stop()
    process.exit(0)
  })

  // 信号处理
  process.on('SIGINT', () => {
    app.emit('exit')
  })

  process.on('SIGTERM', () => {
    app.emit('exit')
  })

  process.on('exit', () => {
    app.stop()
  })

  // 更新状态栏
  app.setStatus(
    [`${resolved.provider.name} / ${resolved.model}`, `mode:${currentMode}`],
    [`${cwd}`]
  )

  // 启动应用
  app.start()
}

main().catch((err) => {
  console.error(Style.TEXT_DANGER + `Fatal: ${err.message}` + Style.RESET)
  process.exit(1)
})
