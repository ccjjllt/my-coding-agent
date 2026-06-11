#!/usr/bin/env node
// ============================================================
// TUI 入口 — Chovy Code 交互式终端界面
// ============================================================

import { resolve } from 'path'
import { existsSync, readFileSync } from 'fs'
import { TUIApp, Style } from '../src/tui/index.mjs'
import { QueryEngine } from '../src/query/QueryEngine.mjs'
import { getAllTools } from '../src/tools/index.mjs'
import { PROVIDERS, resolveProvider, findConfiguredProvider } from '../src/services/providers.mjs'
import { PermissionContext } from '../src/services/permission.mjs'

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

  const cwd = process.argv[2] ? resolve(process.argv[2]) : process.cwd()

  // 解析提供商
  const resolved = findConfiguredProvider()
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

  // 创建 QueryEngine
  let engine = null

  /**
   * 获取或创建 QueryEngine
   */
  function getEngine() {
    if (!engine) {
      engine = new QueryEngine({
        tools: getAllTools(),
        cwd,
        model: resolved.model,
        providerKey: resolved.providerKey,
        provider: resolved.provider,
        permissionCtx: new PermissionContext('bypass'),
      })
    }
    return engine
  }

  // 监听提交事件
  app.on('submit', async ({ text }) => {
    app.showThinking('Processing...')

    try {
      const qe = getEngine()
      let response = ''

      for await (const event of qe.submitMessage(text)) {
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
        break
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
      case 'help':
        app.addMessage('assistant', `Available commands:\n  /clear - Clear messages\n  /model [name] - Change model\n  /help - Show this help`)
        break
      default:
        app.addMessage('assistant', `Unknown command: /${command}`)
    }
  })

  // 监听退出
  app.on('exit', () => {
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
    [`${resolved.provider.name} / ${resolved.model}`],
    [`${cwd}`]
  )

  // 启动应用
  app.start()
}

main().catch((err) => {
  console.error(Style.TEXT_DANGER + `Fatal: ${err.message}` + Style.RESET)
  process.exit(1)
})
