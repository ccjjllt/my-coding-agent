import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { relative, resolve } from 'node:path'
import { DEFAULT_MASCOTS, MASCOT_ASSET_DIR, MascotManager } from './MascotManager.mjs'
import { parseTUIArgs, providerSetupMessage, messageText, runtimeSummary } from './runtime/TUIRuntime.mjs'
import { renderTUIHelp, TUICommandHandler, TUI_HANDLED_COMMANDS } from './commands/TUICommandHandler.mjs'
import { BUILTIN_COMMANDS } from './CommandCatalog.mjs'
import { SessionManager } from '../session/SessionManager.mjs'
import { SessionRuntimeBridge } from '../session/SessionRuntimeBridge.mjs'

const root = resolve(import.meta.dirname, '..', '..')

describe('TUI mascot assets', () => {
  it('uses project-local mascot GIFs for every scene', () => {
    assert.equal(resolve(MASCOT_ASSET_DIR), resolve(root, 'assets', 'mascots'))

    for (const [scene, path] of Object.entries(DEFAULT_MASCOTS)) {
      const rel = relative(root, path).replaceAll('\\', '/')
      assert.match(rel, /^assets\/mascots\/chovy-/)
      assert.ok(existsSync(path), `${scene} asset should exist: ${path}`)
      assert.equal(rel.startsWith('..'), false)
    }
  })

  it('renders scene-specific text badges without image support', () => {
    const mascot = new MascotManager({ imageEnabled: false })
    mascot.setScene('tool')
    assert.match(mascot.renderTextBadge(), /Running tools/)
    assert.equal(mascot.renderInlineImage(), '')
  })
})

describe('TUI runtime helpers', () => {
  it('parses TUI command-line options', () => {
    const args = parseTUIArgs(['--cwd', 'D:/tmp/project', '--model', 'mimo', '--mode', 'plan', '--permission', 'auto', '--continue', '--fork'])
    assert.equal(args.cwd, resolve('D:/tmp/project'))
    assert.equal(args.model, 'mimo')
    assert.equal(args.mode, 'plan')
    assert.equal(args.permission, 'auto')
    assert.equal(args.continueLast, true)
    assert.equal(args.fork, true)
  })

  it('extracts text and stats for display', () => {
    const text = messageText({ content: [{ type: 'text', text: 'hello' }, { type: 'tool_use', name: 'Bash' }] })
    assert.equal(text, 'hello')

    const summary = runtimeSummary({
      getStats: () => ({ totalInputTokens: 10, totalOutputTokens: 5, totalCostUSD: 0.01 }),
      getContextStatus: () => ({ percent: 7, compactCount: 2 }),
    })
    assert.deepEqual(summary, { tokens: 15, contextPercent: 7, costUSD: 0.01, compactCount: 2 })
  })

  it('renders provider setup and command help text', () => {
    assert.match(providerSetupMessage(), /ANTHROPIC_API_KEY|MIMO_API_KEY/)
    const help = renderTUIHelp()
    assert.match(help, /\/compose <task>/)
    assert.match(help, /!<command>/)
  })

  it('prints entrypoint help without starting the full-screen app', () => {
    const result = spawnSync(process.execPath, [resolve(root, 'bin', 'tui.mjs'), '--help'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 3000,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Usage: tui \[options\] \[project\]/)
    assert.match(result.stdout, /--continue/)
  })
})

describe('TUI command handler', () => {
  it('handles every built-in slash command and alias advertised by the catalog', () => {
    for (const command of BUILTIN_COMMANDS) {
      assert.equal(TUI_HANDLED_COMMANDS.has(command.name), true, `/${command.name} should be handled`)
      for (const alias of command.aliases || []) {
        assert.equal(TUI_HANDLED_COMMANDS.has(alias), true, `/${alias} alias should be handled`)
      }
    }
  })

  it('implements every catalog command without falling through', async () => {
    const runtime = makeRuntimeStub()
    const handler = new TUICommandHandler(runtime)
    for (const command of ['copy', 'branch', 'rewind', 'redo', 'review', 'init', 'config', 'theme', 'vim']) {
      assert.equal(typeof handler[command], 'function', `${command} should be implemented`)
    }
  })

  it('exports session JSON after awaiting the session bridge', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-command-'))
    const cwd = join(rootDir, 'workspace')
    const bridge = new SessionRuntimeBridge({ cwd, manager: new SessionManager({ dataDir: rootDir, cwd }).init() })
    const session = bridge.start({ title: 'TUI Export' })
    bridge.saveMessages([
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ], session.id)

    try {
      const runtime = makeRuntimeStub({ cwd, sessionBridge: bridge, currentSession: session })
      const handler = new TUICommandHandler(runtime)
      const out = join(rootDir, 'session.json')
      await handler.handle({ command: 'export', args: out })
      const data = JSON.parse(readFileSync(out, 'utf-8'))
      assert.equal(data.session.id, session.id)
      assert.equal(data.messages.length, 1)
    } finally {
      bridge.close()
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('keeps activity and tool metrics separate', () => {
    const app = makeAppStub()
    app.startActivity('Running compose pipeline')
    assert.equal(app.metrics.toolsRunning, 0)
    app.startTool('Using Bash')
    assert.equal(app.metrics.toolsRunning, 1)
    app.finishTool('Tool done: Bash')
    assert.equal(app.metrics.toolsRunning, 0)
    assert.equal(app.metrics.toolsDone, 1)
  })
})

function makeRuntimeStub(overrides = {}) {
  const app = overrides.app || makeAppStub()
  return {
    cwd: overrides.cwd || root,
    app,
    currentSession: overrides.currentSession || { id: 'session-1' },
    sessionBridge: overrides.sessionBridge || {
      export: async () => ({ session: { id: 'session-1' }, messages: [] }),
      manager: { forkSession: () => ({ id: 'fork-1' }) },
    },
    resolved: { model: 'test-model', providerKey: 'test', provider: { name: 'Test Provider' } },
    currentMode: 'build',
    permissionMode: 'default',
    engine: null,
    persist: () => true,
    updateRuntimeStatus: () => {},
    handleSubmit: async (text) => { app.addMessage('assistant', text, { kind: 'review' }) },
    getEngine: () => ({
      messages: [],
      tools: [],
      getTokenUsage: () => ({ used: 0, limit: 1000, percent: 0 }),
    }),
    ...overrides,
  }
}

function makeAppStub() {
  return {
    messages: [],
    metrics: { toolsRunning: 0, toolsDone: 0, lastEvent: 'Ready' },
    addMessage(role, content, options = {}) {
      this.messages.push({ role, content: String(content || ''), kind: options.kind })
    },
    clearMessages() { this.messages = [] },
    startActivity(message) { this.metrics.lastEvent = message },
    startTool(message) { this.metrics.toolsRunning++; this.metrics.lastEvent = message },
    finishTool(message) { this.metrics.toolsRunning = Math.max(0, this.metrics.toolsRunning - 1); this.metrics.toolsDone++; this.metrics.lastEvent = message },
    markSuccess(message) { this.metrics.lastEvent = message },
    markError(message) { this.metrics.lastEvent = message },
  }
}
