import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { relative, resolve } from 'node:path'
import { DEFAULT_MASCOTS, MASCOT_ASSET_DIR, MascotManager } from './MascotManager.mjs'
import { TUIApp } from './app/index.mjs'
import { parseTUIArgs, providerSetupMessage, messageText, runtimeSummary, TUIRuntime } from './runtime/TUIRuntime.mjs'
import { renderTUIHelp, TUICommandHandler, TUI_HANDLED_COMMANDS } from './commands/TUICommandHandler.mjs'
import { BUILTIN_COMMANDS } from './CommandCatalog.mjs'
import { stripAnsi } from './core/styled.mjs'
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
    assert.match(result.stdout, /Usage: chovy-tui \[options\] \[project\]/)
    assert.match(result.stdout, /--continue/)
  })

  it('treats aborted engine events as terminal instead of success', async () => {
    const app = makeAppStub()
    const runtime = makeTUIRuntimeForSubmit({ app, events: [
      { type: 'text_delta', data: { text: 'partial output' } },
      { type: 'aborted', data: { reason: 'user cancelled' } },
    ] })

    await runtime.handleSubmit('hello')

    assert.equal(app.metrics.lastEvent, 'Turn cancelled: user cancelled')
    assert.equal(app.successes.length, 0)
    assert.deepEqual(app.messages.map(m => [m.role, m.kind, m.content]), [
      ['assistant', undefined, 'partial output'],
      ['system', 'abort', 'Turn cancelled: user cancelled'],
    ])
  })

  it('keeps context-blocked and max-turns events terminal after submit finishes', async () => {
    const blockedApp = makeAppStub()
    const blocked = makeTUIRuntimeForSubmit({ app: blockedApp, events: [
      { type: 'context_blocked', data: { message: 'Context too large', tokens: 99, percent: 101 } },
    ] })
    await blocked.handleSubmit('hello')
    assert.equal(blockedApp.metrics.lastEvent, 'Context too large')
    assert.equal(blockedApp.successes.length, 0)
    assert.deepEqual(blockedApp.messages.map(m => [m.role, m.kind, m.content]), [
      ['system', 'context', 'Context too large'],
    ])

    const maxTurnsApp = makeAppStub()
    const maxTurns = makeTUIRuntimeForSubmit({ app: maxTurnsApp, events: [
      { type: 'max_turns_reached', data: { maxTurns: 3 } },
    ] })
    await maxTurns.handleSubmit('hello')
    assert.equal(maxTurnsApp.metrics.lastEvent, 'Max turns reached: 3')
    assert.equal(maxTurnsApp.successes.length, 0)
  })
})

describe('TUI full-screen failure rendering', () => {
  it('renders aborted turns as visible full-screen failure state', () => {
    const app = new TUIApp({ mascot: { imageEnabled: false } })

    app.markError('Turn cancelled: user cancelled')
    app.addMessage('system', 'Turn cancelled: user cancelled', { kind: 'abort', silent: true })

    const output = stripAnsi(app.layout.render({ width: 120, height: 32 }))
    assert.match(output, /Needs attention/)
    assert.match(output, /\[abort\]/)
    assert.match(output, /Turn cancelled: user cancelled/)
  })

  it('renders runtime errors as visible full-screen failure state', () => {
    const app = new TUIApp({ mascot: { imageEnabled: false } })

    app.markError('Provider failed')
    app.addMessage('assistant', 'Error: Provider failed', { kind: 'error', silent: true })

    const output = stripAnsi(app.layout.render({ width: 120, height: 32 }))
    assert.match(output, /Needs attention/)
    assert.match(output, /\[error\]/)
    assert.match(output, /Error: Provider failed/)
  })

  it('renders slash command suggestions in the compact input area', async () => {
    const app = new TUIApp({ mascot: { imageEnabled: false } })

    app.input.setText('/mo')
    await app.updateSuggestions('/mo')

    const output = stripAnsi(app.layout.render({ width: 100, height: 30 }))
    assert.equal(app.suggestions.type, 'command')
    assert.match(output, /Commands/)
    assert.match(output, /\/model/)
    assert.match(output, /Tab accept/)
  })

  it('keeps full-screen render output within common terminal heights', async () => {
    for (const [width, height] of [[80, 24], [100, 24], [120, 30], [140, 40]]) {
      const app = new TUIApp({ mascot: { imageEnabled: false } })

      app.input.setText('/mo')
      await app.updateSuggestions('/mo')

      const lineCount = stripAnsi(app.layout.render({ width, height })).split('\n').length
      assert.equal(lineCount, height, `${width}x${height} should render exactly ${height} lines`)
    }
  })

  it('renders and accepts file reference suggestions', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-suggest-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(join(cwd, 'src'), { recursive: true })
    await writeFile(join(cwd, 'src', 'agent.mjs'), 'export const ok = true\n', 'utf-8')

    try {
      const app = new TUIApp({ cwd, mascot: { imageEnabled: false } })

      app.input.setText('read @src/ag')
      await app.updateSuggestions(app.input.getText())
      const output = stripAnsi(app.layout.render({ width: 100, height: 30 }))

      assert.equal(app.suggestions.type, 'file')
      assert.match(output, /Files/)
      assert.match(output, /src/)

      app._acceptSuggestion()
      assert.equal(app.input.getText().replaceAll('\\', '/'), 'read @src/agent.mjs')
      assert.equal(app.suggestions.visible, false)
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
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
    for (const command of ['copy', 'branch', 'rewind', 'redo', 'review', 'init', 'config', 'theme', 'vim', 'tools']) {
      assert.equal(typeof handler[command], 'function', `${command} should be implemented`)
    }
  })

  it('lists active TUI tools for the current runtime mode', () => {
    const app = makeAppStub()
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      getEngine: () => ({
        tools: [
          { name: 'FileRead', category: 'file', searchHint: 'read file', isReadOnly: () => true },
          { name: 'FileEdit', category: 'file', searchHint: 'edit file', isReadOnly: () => false },
        ],
      }),
    }))

    handler.tools()

    assert.deepEqual(app.messages.at(-1), {
      role: 'assistant',
      kind: 'tools',
      content: [
        'Active tools: 2',
        'mode: build',
        'permission: default',
        '',
        'FileEdit           file    write - edit file',
        'FileRead           file    read - read file',
      ].join('\n'),
    })
  })

  it('exports session JSON after awaiting the session bridge', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-command-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })
    const bridge = new SessionRuntimeBridge({ cwd, manager: new SessionManager({ dataDir: rootDir, cwd }).init() })
    const session = bridge.start({ title: 'TUI Export' })
    bridge.saveMessages([
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ], session.id)

    try {
      const runtime = makeRuntimeStub({ cwd, sessionBridge: bridge, currentSession: session })
      const handler = new TUICommandHandler(runtime)
      const out = join(cwd, 'session.json')
      await handler.handle({ command: 'export', args: out })
      const data = JSON.parse(readFileSync(out, 'utf-8'))
      assert.equal(data.session.id, session.id)
      assert.equal(data.messages.length, 1)
      assert.deepEqual(readdirSync(cwd).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
    } finally {
      bridge.close()
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('rejects TUI session export paths outside the workspace', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-export-boundary-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })
    const outside = join(rootDir, 'outside-session.json')

    try {
      const app = makeAppStub()
      const runtime = makeRuntimeStub({ cwd, app })
      const handler = new TUICommandHandler(runtime)
      await handler.handle({ command: 'export', args: outside })

      assert.equal(existsSync(outside), false)
      assert.equal(app.errors.at(-1), `Export path must stay within the workspace: ${outside}`)
      assert.deepEqual(app.messages.at(-1), {
        role: 'assistant',
        content: `Command error: Export path must stay within the workspace: ${outside}`,
        kind: 'error',
      })
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('creates AGENTS.md through the atomic write path without temp files', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-init-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })

    try {
      const app = makeAppStub()
      const handler = new TUICommandHandler(makeRuntimeStub({ cwd, app }))

      await handler.handle({ command: 'init', args: '' })

      const out = join(cwd, 'AGENTS.md')
      assert.equal(readFileSync(out, 'utf-8'), '# AGENTS.md\n\n## Project\n\n## Commands\n\n```bash\n# test\n# build\n```\n')
      assert.deepEqual(readdirSync(cwd).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
      assert.deepEqual(app.messages.at(-1), { role: 'system', content: `Created: ${out}`, kind: 'settings' })
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('shows only editable prompt turns in TUI history and preserves compaction boundary', () => {
    const app = makeAppStub()
    const engine = {
      compactSummary: 'older summary',
      messages: [
        { type: 'user', role: 'user', content: [{ type: 'text', text: 'inspect package file' }] },
        { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'FileRead', input: {} }] },
        { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'package data' }] },
        { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'package inspected' }] },
        { type: 'user', role: 'user', content: [{ type: 'text', text: 'next prompt' }] },
      ],
      deleteTurn: () => false,
    }
    const handler = new TUICommandHandler(makeRuntimeStub({ app, getEngine: () => engine }))

    handler.history()

    assert.deepEqual(app.messages.map(m => [m.role, m.kind, m.content]), [[
      'assistant',
      'history',
      '[summary] Previous conversation compacted\n1. You: inspect package file\n2. You: next prompt',
    ]])
  })

  it('rewinds TUI history before the selected prompt turn without treating tool results as turns', async () => {
    const app = makeAppStub()
    const engine = {
      messages: [
        { type: 'user', role: 'user', content: [{ type: 'text', text: 'first prompt' }] },
        { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }] },
        { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'tool output' }] },
        { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'first done' }] },
        { type: 'user', role: 'user', content: [{ type: 'text', text: 'second prompt' }] },
      ],
      deleteTurn: () => false,
    }
    let persisted = false
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      getEngine: () => engine,
      persist: () => { persisted = true },
    }))

    await handler.rewind('2')

    assert.equal(persisted, true)
    assert.equal(engine.messages.length, 4)
    assert.equal(engine.messages[2].content[0].type, 'tool_result')
    assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Rewound before turn 2.', kind: 'history' })
  })

  it('awaits TUI branch persistence before forking', async () => {
    const app = makeAppStub()
    const events = []
    const runtime = makeRuntimeStub({
      app,
      currentSession: { id: 'session-before-branch' },
      persist: async () => {
        events.push('persist:start')
        await Promise.resolve()
        events.push('persist:end')
      },
      sessionBridge: {
        session: { id: 'session-before-branch' },
        manager: {
          forkSession: (id) => {
            events.push(`fork:${id}`)
            return { id: 'fork-after-persist' }
          },
        },
      },
      getEngine: () => ({ messages: [], tools: [] }),
      updateRuntimeStatus: () => { events.push('status') },
    })
    const handler = new TUICommandHandler(runtime)

    await handler.branch()

    assert.deepEqual(events, ['persist:start', 'persist:end', 'fork:session-before-branch', 'status'])
    assert.equal(runtime.currentSession.id, 'fork-after-persist')
    assert.equal(runtime.sessionBridge.session.id, 'fork-after-persist')
    assert.equal(runtime.engine, null)
    assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Branched session: fork-after-persist', kind: 'session' })
  })

  it('awaits TUI save persistence before reporting success', async () => {
    const app = makeAppStub()
    const events = []
    const runtime = makeRuntimeStub({
      app,
      currentSession: { id: 'session-save-order' },
      persist: async () => {
        events.push('persist:start')
        await Promise.resolve()
        events.push('persist:end')
      },
    })
    const handler = new TUICommandHandler(runtime)

    await handler.handle({ command: 'save', args: '' })

    assert.deepEqual(events, ['persist:start', 'persist:end'])
    assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Saved session: session-save-order', kind: 'session' })
  })

  it('renders async TUI command failures through the command error path', async () => {
    const app = makeAppStub()
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      sessionBridge: {
        export: async () => { throw new Error('export failed late') },
        manager: { forkSession: () => ({ id: 'fork-1' }) },
      },
    }))

    await handler.handle({ command: 'export', args: '' })

    assert.equal(app.errors.at(-1), 'export failed late')
    assert.deepEqual(app.messages.at(-1), {
      role: 'assistant',
      content: 'Command error: export failed late',
      kind: 'error',
    })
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

function makeTUIRuntimeForSubmit({ app = makeAppStub(), events = [] } = {}) {
  const runtime = Object.create(TUIRuntime.prototype)
  Object.assign(runtime, {
    app,
    inputProcessor: { parse: async (text) => ({ type: 'prompt', content: text }) },
    resolved: { model: 'test-model', providerKey: 'test', provider: { name: 'Test Provider' } },
    persist: () => true,
    getEngine: () => ({
      stats: { totalInputTokens: 1, totalOutputTokens: 2, totalCostUSD: 0 },
      getStats: () => ({ totalInputTokens: 1, totalOutputTokens: 2, totalCostUSD: 0 }),
      getContextStatus: () => ({ percent: 0, compactCount: 0 }),
      submitMessage: async function* () {
        for (const event of events) yield event
      },
    }),
  })
  return runtime
}

function makeAppStub() {
  return {
    messages: [],
    successes: [],
    errors: [],
    assistantFinished: [],
    liveAssistant: '',
    metrics: { toolsRunning: 0, toolsDone: 0, lastEvent: 'Ready' },
    addMessage(role, content, options = {}) {
      this.messages.push({ role, content: String(content || ''), kind: options.kind })
    },
    appendAssistantDelta(text) { this.liveAssistant += text || ''; this.metrics.lastEvent = 'Streaming response' },
    finishAssistantMessage(options = {}) {
      this.assistantFinished.push(options)
      const text = this.liveAssistant.trimEnd()
      this.liveAssistant = ''
      if (text) this.addMessage('assistant', text, options)
    },
    showThinking(message) { this.metrics.lastEvent = message },
    clearMessages() { this.messages = [] },
    startActivity(message) { this.metrics.lastEvent = message },
    startTool(message) { this.metrics.toolsRunning++; this.metrics.lastEvent = message },
    finishTool(message) { this.metrics.toolsRunning = Math.max(0, this.metrics.toolsRunning - 1); this.metrics.toolsDone++; this.metrics.lastEvent = message },
    markSuccess(message) { this.successes.push(message); this.metrics.lastEvent = message },
    markError(message) { this.errors.push(message); this.metrics.lastEvent = message },
    updateMetrics(patch = {}) { this.metrics = { ...this.metrics, ...patch } },
  }
}
