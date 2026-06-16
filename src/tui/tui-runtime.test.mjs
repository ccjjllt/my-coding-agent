import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { relative, resolve } from 'node:path'
import { DEFAULT_MASCOTS, MASCOT_ASSET_DIR, MascotManager } from './MascotManager.mjs'
import { AppState, TUIApp } from './app/index.mjs'
import { TUILayoutRenderer } from './app/TUILayoutRenderer.mjs'
import { parseTUIArgs, providerSetupMessage, messageText, runtimeSummary, renderPermissionDetail, renderPermissionPrompt, TUIRuntime } from './runtime/TUIRuntime.mjs'
import { applyPermissionRuleConfig, deletePermissionRuleConfig, formatGitDiffResult, parseActorCommand, parseCheckpointCommand, parseCoordinatorCommand, parseLspCommand, parseMcpCommand, parseNoteCommand, parsePermissionCommand, parseSkillCommand, parseTaskCommand, parseVoiceCommand, parseWatchCommand, parseWorkflowCommand, parseWorktreeCommand, renderMcpStatus, renderPermissionRules, renderRecentToolActivity, renderToolActivityDetail, renderTUIHelp, renderWorktrees, TUICommandHandler, TUI_HANDLED_COMMANDS } from './commands/TUICommandHandler.mjs'
import { BUILTIN_COMMANDS } from './CommandCatalog.mjs'
import { Style, stripAnsi } from './core/styled.mjs'
import { SessionManager } from '../session/SessionManager.mjs'
import { SessionRuntimeBridge } from '../session/SessionRuntimeBridge.mjs'
import { PermissionContext } from '../permissions/permissions.mjs'
import { TUIControlServer, normalizeLocalHost, MAX_APPEND_PROMPT_BYTES } from './runtime/TUIControlServer.mjs'
import { InputProcessor } from '../input/index.mjs'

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

  it('renders a multi-line ASCII mascot when inline images are disabled', () => {
    const mascot = new MascotManager({ imageEnabled: false })
    mascot.setScene('success')

    const lines = mascot.renderBlock()

    assert.ok(lines.length >= 5)
    assert.match(stripAnsi(lines.join('\n')), /Turn completed/)
  })

  it('renders an inline mascot image once without consuming it during layout measurement', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-mascot-image-'))
    const mascotFile = join(rootDir, 'mascot.gif')
    const previous = process.env.CHOVY_TUI_IMAGES
    process.env.CHOVY_TUI_IMAGES = '1'
    await writeFile(mascotFile, Buffer.from('gif'), 'utf-8')

    try {
      const mascot = new MascotManager({
        paths: { idle: mascotFile },
        minImageIntervalMs: 10_000,
      })
      const renderer = new TUILayoutRenderer(makeLayoutAppStub({ mascot }))

      const output = renderer.render({ width: 100, height: 24 })

      assert.equal((output.match(/\x1b\]1337;File=/g) || []).length, 1)
      assert.doesNotMatch(output, /Ready for the next prompt/)
    } finally {
      if (previous === undefined) delete process.env.CHOVY_TUI_IMAGES
      else process.env.CHOVY_TUI_IMAGES = previous
      await rm(rootDir, { recursive: true, force: true })
    }
  })
})

describe('TUI runtime helpers', () => {
  it('parses TUI command-line options', () => {
    const args = parseTUIArgs(['--cwd', 'D:/tmp/project', '--model', 'mimo', '--mode', 'plan', '--permission', 'auto', '--port', '27654', '--continue', '--fork'])
    assert.equal(args.cwd, resolve('D:/tmp/project'))
    assert.equal(args.model, 'mimo')
    assert.equal(args.mode, 'plan')
    assert.equal(args.permission, 'auto')
    assert.equal(args.port, 27654)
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
    assert.deepEqual(summary, { tokens: 15, inputTokens: 10, outputTokens: 5, contextPercent: 7, costUSD: 0.01, compactCount: 2 })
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
    assert.match(result.stdout, /Usage: chovy \[options\] \[project\]/)
    assert.match(result.stdout, /--continue/)
    assert.match(result.stdout, /--port <port>/)
  })

  it('rejects non-local TUI control server hosts', () => {
    assert.equal(normalizeLocalHost('localhost'), 'localhost')
    assert.throws(() => normalizeLocalHost('0.0.0.0'), /must bind to localhost/)
  })

  it('starts and closes an injected TUI control server from runtime options', async () => {
    const app = makeAppStub()
    const events = []
    class FakeControlServer {
      constructor(options) { this.options = options; this.url = 'http://127.0.0.1:34567' }
      async start() { events.push(['start', this.options.port, this.options.host]); return this }
      async close() { events.push(['close']) }
    }
    const runtime = makeRuntimeStub({
      app,
      args: { port: 34567 },
      config: { server: { hostname: '127.0.0.1' } },
      createControlServer: FakeControlServer,
      appendPromptText: TUIRuntime.prototype.appendPromptText,
      startControlServer: TUIRuntime.prototype.startControlServer,
      close: TUIRuntime.prototype.close,
      unsubscribers: [],
      sessionBridge: { close() {} },
      engine: null,
    })

    await runtime.startControlServer()
    assert.deepEqual(events, [['start', 34567, '127.0.0.1']])
    assert.equal(app.metrics.lastEvent, 'TUI control server: http://127.0.0.1:34567')

    const appended = await runtime.controlServer.options.onAppendPrompt('@src/index.mjs')
    assert.equal(app.inputText, '@src/index.mjs')
    assert.deepEqual(appended, { text: '@src/index.mjs' })

    await runtime.close()
    assert.deepEqual(events, [['start', 34567, '127.0.0.1'], ['close']])
  })

  it('closes runtime resources once and continues after cleanup failures', async () => {
    const calls = []
    const runtime = makeRuntimeStub({
      close: TUIRuntime.prototype.close,
      unsubscribers: [
        () => { calls.push('unsubscribe-1'); throw new Error('unsubscribe failed') },
        () => calls.push('unsubscribe-2'),
      ],
      controlServer: {
        close: async () => { calls.push('control-server'); throw new Error('control failed') },
      },
      persist: () => { calls.push('persist'); throw new Error('persist failed') },
      sessionBridge: { close: () => calls.push('session') },
      engine: { close: async () => calls.push('engine') },
      pluginRuntime: { dispose: () => calls.push('plugin') },
    })

    const first = runtime.close()
    const second = runtime.close()
    assert.equal(first, second)

    const result = await first
    await runtime.close()

    assert.equal(result.ok, false)
    assert.equal(result.errors.length, 3)
    assert.deepEqual(calls, [
      'unsubscribe-1',
      'unsubscribe-2',
      'control-server',
      'persist',
      'session',
      'engine',
      'plugin',
    ])
  })

  it('serves /app and /tui/append-prompt on localhost only', async () => {
    const appends = []
    const server = await new TUIControlServer({
      port: 0,
      host: '127.0.0.1',
      appInfo: { sessionId: 'session-http' },
      onAppendPrompt: async (text, options) => {
        appends.push([text, options.submit])
        return { text: `existing ${text}` }
      },
    }).start()

    try {
      const health = await fetch(`${server.url}/app`)
      assert.equal(health.status, 200)
      const healthJson = await health.json()
      assert.equal(healthJson.app, 'chovy-code-tui')
      assert.equal(healthJson.sessionId, 'session-http')

      const appended = await fetch(`${server.url}/tui/append-prompt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: '@src/index.mjs', submit: true }),
      })
      assert.equal(appended.status, 200)
      assert.deepEqual(await appended.json(), { ok: true, appended: 14, text: 'existing @src/index.mjs' })
      assert.deepEqual(appends, [['@src/index.mjs', true]])

      const missingText = await fetch(`${server.url}/tui/append-prompt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: '' }),
      })
      assert.equal(missingText.status, 400)
    } finally {
      await server.close()
    }
  })

  it('submits appended editor line references through the normal input processor path', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-append-line-ref-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })
    await writeFile(join(cwd, 'notes.txt'), ['one', 'two', 'three'].join('\n'), 'utf-8')

    const app = new TUIApp({ cwd, mascot: { imageEnabled: false } })
    const submitted = []
    let resolveSubmitted
    const submittedDone = new Promise(resolve => { resolveSubmitted = resolve })
    app.on('submit', async ({ text }) => {
      const processor = new InputProcessor({ cwd })
      submitted.push(await processor.parse(text))
      resolveSubmitted()
    })

    const server = await new TUIControlServer({
      port: 0,
      onAppendPrompt: async (text, options) => ({ text: app.appendPromptText(text, options) }),
    }).start()

    try {
      const response = await fetch(`${server.url}/tui/append-prompt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Review @notes.txt#L2-L3', submit: true }),
      })

      assert.equal(response.status, 200)
      await submittedDone
      assert.equal(submitted.length, 1)
      assert.equal(submitted[0].type, 'prompt')
      assert.deepEqual(submitted[0].references[0].range, { start: 2, end: 3 })
      assert.match(submitted[0].content[1].text, /Referenced file: notes\.txt#L2-L3/)
      assert.match(submitted[0].content[1].text, /```\ntwo\nthree\n```/)
      assert.doesNotMatch(submitted[0].content[1].text, /\none\n/)
    } finally {
      await server.close()
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('bounds TUI control server append-prompt request bodies', async () => {
    const server = await new TUIControlServer({ port: 0, maxBodyBytes: 16, onAppendPrompt: async () => ({ text: '' }) }).start()
    try {
      const response = await fetch(`${server.url}/tui/append-prompt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'x'.repeat(MAX_APPEND_PROMPT_BYTES) }),
      })
      assert.equal(response.status, 413)
    } finally {
      await server.close()
    }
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

  it('runs bang shell input through the active Bash tool and permission context', async () => {
    const app = makeAppStub()
    const calls = []
    const runtime = makeTUIRuntimeForSubmit({
      app,
      engine: {
        messages: [],
        stats: { totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 },
        getStats: () => ({ totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 }),
        getContextStatus: () => ({ percent: 0, compactCount: 0 }),
        permissionCtx: {
          check: async (tool, input) => {
            calls.push(['permission', tool.name, input.command])
            return { allowed: true }
          },
        },
        tools: [{
          name: 'Bash',
          call: async (input, context) => {
            calls.push(['call', input.command, context.cwd, context.model, context.permissionCtx ? 'permissionCtx' : 'missing'])
            return { output: 'hello from bash', metadata: { exitCode: 0 } }
          },
        }],
      },
    })

    await runtime.handleSubmit('!echo hello')

    assert.deepEqual(calls, [
      ['permission', 'Bash', 'echo hello'],
      ['call', 'echo hello', root, 'test-model', 'permissionCtx'],
    ])
    assert.deepEqual(app.messages.at(-1), { role: 'assistant', content: 'hello from bash', kind: 'tool' })
    assert.equal(app.toolEvents.at(-1).name, 'Bash')
    assert.equal(app.toolEvents.at(-1).status, 'done')
    assert.match(app.toolEvents.at(-1).input, /echo hello/)
    assert.match(app.toolEvents.at(-1).output, /hello from bash/)
    assert.match(runtime.getEngine().messages.at(-1).content[0].text, /\[Shell command\]/)
  })

  it('does not execute bang shell input when Bash permission is denied', async () => {
    const app = makeAppStub()
    let called = false
    const runtime = makeTUIRuntimeForSubmit({
      app,
      engine: {
        messages: [],
        stats: { totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 },
        getStats: () => ({ totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 }),
        getContextStatus: () => ({ percent: 0, compactCount: 0 }),
        permissionCtx: {
          check: async () => ({ allowed: false, message: 'Dangerous command: rm -rf' }),
        },
        tools: [{
          name: 'Bash',
          call: async () => { called = true; return { output: 'should not happen' } },
        }],
      },
    })

    await runtime.handleSubmit('!rm -rf dist')

    assert.equal(called, false)
    assert.equal(app.metrics.lastEvent, 'Dangerous command: rm -rf')
    assert.equal(app.toolEvents.at(-1).status, 'denied')
    assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Bash denied\nDangerous command: rm -rf', kind: 'tool' })
    assert.match(runtime.getEngine().messages.at(-1).content[0].text, /\[Shell command denied\]/)
  })

  it('runs bang shell input after TUI permission confirmation', async () => {
    const app = makeAppStub()
    const prompts = []
    app.showDialog = async (options) => {
      prompts.push(options)
      return 'Allow once'
    }
    const calls = []
    const runtime = makeTUIRuntimeForSubmit({ app })
    Object.assign(runtime, {
      permissionMode: 'default',
      config: {},
      createPermissionContext: TUIRuntime.prototype.createPermissionContext,
      confirmPermission: TUIRuntime.prototype.confirmPermission,
    })
    const permissionCtx = runtime.createPermissionContext()
    const engine = {
      messages: [],
      stats: { totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 },
      getStats: () => ({ totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 }),
      getContextStatus: () => ({ percent: 0, compactCount: 0 }),
      permissionCtx,
      tools: [{
        name: 'Bash',
        isReadOnly: () => false,
        call: async (input) => {
          calls.push(input.command)
          return { output: 'wrote file', metadata: { exitCode: 0 } }
        },
      }],
    }
    runtime.getEngine = () => engine

    await runtime.handleSubmit('!echo hi > out.txt')

    assert.deepEqual(calls, ['echo hi > out.txt'])
    assert.equal(prompts.length, 1)
    assert.equal(prompts[0].title, 'Permission required: Bash')
    assert.match(prompts[0].message, /output redirection/)
    assert.deepEqual(app.messages.at(-1), { role: 'assistant', content: 'wrote file', kind: 'tool' })
  })

  it('renders bang shell tool failures without leaving tool activity running', async () => {
    const app = makeAppStub()
    const runtime = makeTUIRuntimeForSubmit({
      app,
      engine: {
        messages: [],
        stats: { totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 },
        getStats: () => ({ totalInputTokens: 0, totalOutputTokens: 0, totalCostUSD: 0 }),
        getContextStatus: () => ({ percent: 0, compactCount: 0 }),
        permissionCtx: { check: async () => ({ allowed: true }) },
        tools: [{
          name: 'Bash',
          call: async () => { throw new Error('spawn failed') },
        }],
      },
    })

    await runtime.handleSubmit('!echo hello')

    assert.equal(app.metrics.toolsRunning, 0)
    assert.equal(app.metrics.lastEvent, 'Shell execution error: spawn failed')
    assert.equal(app.toolEvents.at(-1).status, 'failed')
    assert.deepEqual(app.messages.at(-1), { role: 'assistant', content: 'Shell execution error: spawn failed', kind: 'error' })
    assert.match(runtime.getEngine().messages.at(-1).content[0].text, /\[Shell command failed\]/)
  })

  it('records engine tool start and result details for the TUI transcript', async () => {
    const app = makeAppStub()
    const runtime = makeTUIRuntimeForSubmit({ app, events: [
      { type: 'tool_use_start', data: { id: 'toolu_1', name: 'FileRead', input: { file_path: 'package.json' } } },
      { type: 'tool_result', data: { id: 'toolu_1', name: 'FileRead', result: { content: [{ type: 'tool_result', content: 'package data', is_error: false }] } } },
    ] })

    await runtime.handleSubmit('inspect package')

    assert.equal(app.metrics.toolsRunning, 0)
    assert.equal(app.toolEvents.length, 1)
    assert.equal(app.toolEvents[0].name, 'FileRead')
    assert.equal(app.toolEvents[0].status, 'done')
    assert.match(app.toolEvents[0].input, /package\.json/)
    assert.match(app.toolEvents[0].output, /package data/)
    assert.match(app.toolEvents[0].rawInput, /package\.json/)
    assert.match(app.toolEvents[0].rawOutput, /package data/)
    assert.match(renderRecentToolActivity(app.toolEvents).join('\n'), /FileRead/)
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

  it('renders dialog choices in the full-screen layout and resolves selection', async () => {
    const app = new TUIApp({ mascot: { imageEnabled: false } })
    app.state = AppState.EXECUTING

    const result = app.showDialog({
      title: 'Permission required: Bash',
      message: 'Command contains output redirection\nTool: Bash\nInput: {"command":"echo hi > out.txt"}',
      options: ['Allow once', 'Allow session', 'Deny'],
    })

    const output = stripAnsi(app.layout.render({ width: 100, height: 30 }))
    assert.equal(output.split('\n').length, 30)
    assert.match(output, /Permission required: Bash/)
    assert.match(output, /Command contains output redirection/)
    assert.match(output, /Allow once/)
    assert.match(output, /Allow session/)

    app._handleKey({ name: 'down' })
    app._handleKey({ name: 'return' })
    assert.equal(await result, 'Allow session')
    assert.equal(app.state, AppState.EXECUTING)
  })

  it('toggles permission dialog detail without losing the selected action', async () => {
    const app = new TUIApp({ mascot: { imageEnabled: false } })
    app.state = AppState.EXECUTING

    const result = app.showDialog({
      title: 'Permission required: FileEdit',
      message: 'Summary only',
      detail: 'Full input:\n{"file_path":"src/app.mjs","old_string":"before","new_string":"after"}',
      options: ['Allow once', 'Deny'],
    })

    let output = stripAnsi(app.layout.render({ width: 100, height: 32 }))
    assert.match(output, /Summary only/)
    assert.doesNotMatch(output, /old_string/)
    assert.match(output, /D details/)

    app._handleKey({ name: 'd' })
    output = stripAnsi(app.layout.render({ width: 100, height: 32 }))
    assert.match(output, /Full input:/)
    assert.match(output, /old_string/)

    app._handleKey({ name: 'down' })
    app._handleKey({ name: 'return' })
    assert.equal(await result, 'Deny')
    assert.equal(app.state, AppState.EXECUTING)
  })

  it('queues concurrent dialogs without replacing the active prompt', async () => {
    const app = new TUIApp({ mascot: { imageEnabled: false } })
    app.state = AppState.EXECUTING

    const first = app.showDialog({ title: 'First permission', message: 'first request', options: ['Allow once', 'Deny'] })
    const second = app.showDialog({ title: 'Second permission', message: 'second request', options: ['Allow once', 'Deny'] })

    let output = stripAnsi(app.layout.render({ width: 100, height: 32 }))
    assert.match(output, /First permission/)
    assert.doesNotMatch(output, /Second permission/)

    app._handleKey({ name: 'return' })
    assert.equal(await first, 'Allow once')

    output = stripAnsi(app.layout.render({ width: 100, height: 32 }))
    assert.match(output, /Second permission/)
    assert.doesNotMatch(output, /First permission/)

    app._handleKey({ name: 'down' })
    app._handleKey({ name: 'return' })
    assert.equal(await second, 'Deny')
    assert.equal(app.state, AppState.EXECUTING)
  })

  it('renders richer edit context in permission prompts', () => {
    const prompt = renderPermissionPrompt(
      { name: 'FileEdit' },
      {
        file_path: 'src/app.mjs',
        old_string: 'const enabled = false\n',
        new_string: 'const enabled = true\n',
        replace_all: false,
      },
      { reason: 'needs_confirmation', message: 'User confirmation required: FileEdit' },
    )

    assert.match(prompt, /Tool: FileEdit/)
    assert.match(prompt, /Reason: needs_confirmation/)
    assert.match(prompt, /Path: src\/app\.mjs/)
    assert.match(prompt, /Operation: replace one match/)
    assert.match(prompt, /Old: \d+ bytes, 2 line\(s\)/)
    assert.match(prompt, /New preview: const enabled = true/)
    assert.doesNotMatch(prompt, /Input: \{/) 
  })

  it('renders full permission detail for large edit inputs', () => {
    const detail = renderPermissionDetail(
      { name: 'FileEdit' },
      {
        file_path: 'src/app.mjs',
        old_string: 'const enabled = false\nconst count = 1\n',
        new_string: 'const enabled = true\nconst count = 2\n',
        replace_all: true,
      },
      { reason: 'needs_confirmation', message: 'User confirmation required: FileEdit' },
    )

    assert.match(detail, /Full input:/)
    assert.match(detail, /"replace_all": true/)
    assert.match(detail, /Old text:\nconst enabled = false/)
    assert.match(detail, /New text:\nconst enabled = true/)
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
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-suggest-'))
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

  it('applies real TUI theme profiles to styled components', () => {
    const app = new TUIApp({ mascot: { imageEnabled: false } })

    assert.equal(app.theme, 'terminal')
    const terminalBg = Style.BG_PRIMARY

    assert.equal(app.setTheme('Terminal'), 'terminal')
    assert.equal(app.setTheme('dark'), 'terminal')
    assert.equal(app.setTheme('mono'), 'mono')
    assert.equal(app.theme, 'mono')
    assert.equal(Style.BG_PRIMARY, '')

    assert.equal(app.setTheme('contrast'), 'contrast')
    assert.equal(app.theme, 'contrast')
    assert.notEqual(Style.BG_PRIMARY, '')

    assert.equal(app.setTheme('missing'), null)
    assert.equal(app.theme, 'contrast')

    assert.equal(app.setTheme('terminal'), 'terminal')
    assert.equal(Style.BG_PRIMARY, terminalBg)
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
    app.toolEvents.push({ id: 1, name: 'Bash', status: 'done', durationMs: 12, input: '{"command":"echo ok"}', output: 'ok' })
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
        '',
        'Recent tool activity:',
        '#1   done    Bash               12ms in:{"command":"echo ok"} out:ok',
        '',
        'Use /tools last or /tools <id> for details.',
      ].join('\n'),
    })
  })

  it('renders detailed TUI tool activity by id or latest event', () => {
    const app = makeAppStub()
    app.toolEvents.push({
      id: 7,
      name: 'FileEdit',
      status: 'done',
      durationMs: 34,
      label: 'Tool done: FileEdit',
      input: '{"file_path":"a.mjs"}',
      output: 'short output',
      rawInput: '{"file_path":"a.mjs","old_string":"before","new_string":"after"}',
      rawOutput: 'full output with edited lines',
    })
    const handler = new TUICommandHandler(makeRuntimeStub({ app }))

    handler.tools('7')

    assert.match(app.messages.at(-1).content, /Tool #7 FileEdit/)
    assert.match(app.messages.at(-1).content, /old_string/)
    assert.match(app.messages.at(-1).content, /full output with edited lines/)
    assert.match(renderToolActivityDetail(app.toolEvents, 'last'), /Tool #7 FileEdit/)
    assert.match(renderToolActivityDetail(app.toolEvents, '404'), /No tool activity found/)
  })

  it('applies real TUI themes and reports unknown themes clearly', () => {
    const app = makeAppStub({ theme: 'terminal' })
    const applied = []
    app.getThemes = () => ['terminal', 'mono', 'contrast']
    app.setTheme = (name) => {
      if (!app.getThemes().includes(name)) return null
      app.theme = name
      applied.push(name)
      return name
    }
    const handler = new TUICommandHandler(makeRuntimeStub({ app }))

    handler.theme('mono')
    assert.equal(app.theme, 'mono')
    assert.deepEqual(applied, ['mono'])
    assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Theme: mono', kind: 'settings' })

    handler.theme('unknown')
    assert.equal(app.theme, 'mono')
    assert.match(app.messages.at(-1).content, /Unknown theme: unknown/)
    assert.match(app.messages.at(-1).content, /terminal, mono, contrast/)

    handler.theme('')
    assert.match(app.messages.at(-1).content, /Theme: mono/)
    assert.match(app.messages.at(-1).content, /Available: terminal, mono, contrast/)
  })

  it('routes /model without arguments through the React model picker when available', async () => {
    const app = makeAppStub()
    app.openModelPicker = async () => 'minimax/MiniMax-M2.7'
    const picked = []
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      setModel: (name) => {
        picked.push(name)
        return { model: 'MiniMax-M2.7' }
      },
    }))

    await handler.model('')

    assert.deepEqual(picked, ['minimax/MiniMax-M2.7'])
    assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Model changed to MiniMax-M2.7', kind: 'model' })
  })

  it('routes /resume without arguments through the React session picker when available', async () => {
    const app = makeAppStub()
    app.openSessionPicker = async () => 'session-picked'
    const resumed = []
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      resumeSession: (sessionId) => {
        resumed.push(sessionId)
        return { id: sessionId, title: 'Picked Session' }
      },
    }))

    await handler.resume('')

    assert.deepEqual(resumed, ['session-picked'])
    assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Resumed session: Picked Session', kind: 'session' })
  })

  it('formats git diff results without depending on the legacy shell executor', () => {
    assert.equal(formatGitDiffResult({ stdout: '', stderr: '', exitCode: 0, metadata: {} }), 'No diff.')
    assert.equal(formatGitDiffResult({
      stdout: 'diff --git a/a.mjs b/a.mjs\n+ok\n',
      stderr: '',
      exitCode: 0,
      metadata: {},
    }), 'diff --git a/a.mjs b/a.mjs\n+ok')
    assert.match(formatGitDiffResult({
      stdout: '',
      stderr: 'Path is outside the workspace.',
      exitCode: 1,
      metadata: { rejected: true, truncated: true },
    }), /Path is outside the workspace\.\nOutput truncated after \d+ bytes\nExit code: 1/)
  })

  it('parses actor slash command operations', () => {
    assert.deepEqual(parseActorCommand('', 'session-1'), { action: 'list', session_id: 'session-1' })
    assert.deepEqual(parseActorCommand('status Explore-1', 'session-1'), { action: 'status', actor_id: 'Explore-1', session_id: 'session-1' })
    assert.deepEqual(parseActorCommand('cancel Explore-1', 'session-1'), { action: 'cancel', actor_id: 'Explore-1', session_id: 'session-1' })
    assert.deepEqual(parseActorCommand('spawn Explore scan code --background', 'session-1'), {
      action: 'spawn',
      agent_type: 'Explore',
      task: 'scan code',
      description: 'scan code',
      background: true,
      session_id: 'session-1',
    })
    assert.equal(parseActorCommand('status', 'session-1'), null)
    assert.equal(parseActorCommand('spawn Explore', 'session-1'), null)
  })

  it('lists available built-in agents in the TUI command surface', () => {
    const app = makeAppStub()
    const handler = new TUICommandHandler(makeRuntimeStub({ app }))

    handler.agents()

    assert.equal(app.messages.at(-1).kind, 'agents')
    assert.match(app.messages.at(-1).content, /general-purpose/)
    assert.match(app.messages.at(-1).content, /Explore/)
    assert.match(app.messages.at(-1).content, /verification/)
  })

  it('routes actor slash commands through the active Actor tool and permission context', async () => {
    const app = makeAppStub()
    const calls = []
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      currentSession: { id: 'session-actor' },
      getEngine: () => ({
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        permissionCtx: {
          check: async (tool, input) => {
            calls.push(['permission', tool.name, input.operation.action])
            return { allowed: true }
          },
        },
        tools: [{
          name: 'Actor',
          call: async (input, context) => {
            calls.push(['call', input.operation.action, input.operation.session_id, context.sessionId, context.permissionCtx ? 'permissionCtx' : 'missing'])
            return { output: 'No active actors', metadata: { count: 0 } }
          },
        }],
      }),
    }))

    await handler.handle({ command: 'actor', args: 'list' })

    assert.deepEqual(calls, [
      ['permission', 'Actor', 'list'],
      ['call', 'list', 'session-actor', 'session-actor', 'permissionCtx'],
    ])
    assert.equal(app.metrics.toolsRunning, 0)
    assert.equal(app.metrics.lastEvent, 'Actor list complete')
    assert.deepEqual(app.messages.at(-1), { role: 'assistant', content: 'No active actors', kind: 'worker' })
  })

  it('parses coordinator slash command options conservatively', () => {
    assert.deepEqual(parseCoordinatorCommand('audit src --agent Explore --tier cheap-explore --max-turns 3 --no-arbitrate --no-auto-route', 'session-coord'), {
      tasks: [{
        readOnly: true,
        agentType: 'Explore',
        tier: 'cheap-explore',
        maxTurns: 3,
        prompt: 'audit src',
        description: 'audit src',
      }],
      sessionId: 'session-coord',
      arbitrate: false,
      autoRoute: false,
      task: 'audit src',
    })
    assert.deepEqual(parseCoordinatorCommand('--write implement fix --model strong-model --description "patch worker"', 'session-coord').tasks[0], {
      readOnly: false,
      model: 'strong-model',
      description: 'patch worker',
      prompt: 'implement fix',
    })
    assert.equal(parseCoordinatorCommand('', 'session-coord'), null)
    assert.equal(parseCoordinatorCommand('audit --max-turns nope', 'session-coord'), null)
  })

  it('routes coordinator slash commands through the active Coordinator tool', async () => {
    const app = makeAppStub()
    const calls = []
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      currentSession: { id: 'session-coord' },
      getEngine: () => ({
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        permissionCtx: {
          check: async (tool, input, context) => {
            calls.push(['permission', tool.name, input.tasks[0].prompt, context?.autoApprove === true])
            return { allowed: true }
          },
        },
        tools: [{
          name: 'Coordinator',
          call: async (input, context) => {
            calls.push(['call', input.tasks[0].agentType, input.tasks[0].readOnly, input.arbitrate, input.autoRoute, input.sessionId, context.sessionId, context.permissionCtx ? 'permissionCtx' : 'missing'])
            return { output: 'Coordinator ok' }
          },
        }],
      }),
    }))

    await handler.handle({ command: 'coord', args: 'audit src --agent Explore --no-arbitrate --no-auto-route' })

    assert.deepEqual(calls, [
      ['permission', 'Coordinator', 'audit src', true],
      ['call', 'Explore', true, false, false, 'session-coord', 'session-coord', 'permissionCtx'],
    ])
    assert.equal(app.metrics.toolsRunning, 0)
    assert.equal(app.metrics.lastEvent, 'Coordinator dispatch complete')
    assert.deepEqual(app.messages.at(-1), { role: 'assistant', content: 'Coordinator ok', kind: 'worker' })
  })

  it('parses task, note, and checkpoint slash command operations', () => {
    assert.deepEqual(parseTaskCommand('', 'session-1'), { action: 'list', session_id: 'session-1', include_terminal: false })
    assert.deepEqual(parseTaskCommand('list blocked --all', 'session-1'), { action: 'list', session_id: 'session-1', include_terminal: true, status: 'blocked' })
    assert.deepEqual(parseTaskCommand('create ship TUI task command', 'session-1'), { action: 'create', summary: 'ship TUI task command', session_id: 'session-1' })
    assert.deepEqual(parseTaskCommand('done T1 verified', 'session-1'), { action: 'done', id: 'T1', session_id: 'session-1', event_summary: 'verified' })
    assert.deepEqual(parseTaskCommand('rename T1 better summary', 'session-1'), { action: 'rename', id: 'T1', summary: 'better summary', session_id: 'session-1' })
    assert.equal(parseTaskCommand('done', 'session-1'), null)

    assert.deepEqual(parseNoteCommand('', 'session-1'), { toolName: 'NoteRead', input: { sessionId: 'session-1' } })
    assert.deepEqual(parseNoteCommand('write remember this', 'session-1'), { toolName: 'NoteWrite', input: { content: 'remember this', sessionId: 'session-1' } })
    assert.deepEqual(parseNoteCommand('quick note', 'session-1'), { toolName: 'NoteWrite', input: { content: 'quick note', sessionId: 'session-1' } })
    assert.equal(parseNoteCommand('write', 'session-1'), null)

    assert.deepEqual(parseCheckpointCommand('load session-x', 'session-1'), { toolName: 'CheckpointLoad', input: { sessionId: 'session-x' } })
    assert.deepEqual(parseCheckpointCommand('save pause here', 'session-1'), {
      toolName: 'CheckpointSave',
      input: { sessionId: 'session-1', activeIntent: 'pause here', nextAction: 'Continue from the current TUI session.' },
    })
  })

  it('routes task, note, and checkpoint commands through runtime tools with session context', async () => {
    const app = makeAppStub()
    const calls = []
    const tools = ['Task', 'NoteWrite', 'CheckpointSave'].map(name => ({
      name,
      call: async (input, context) => {
        calls.push(['call', name, input.operation?.action || input.content || input.activeIntent, context.sessionId, context.permissionCtx ? 'permissionCtx' : 'missing'])
        return { output: `${name} ok` }
      },
    }))
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      currentSession: { id: 'session-tools' },
      getEngine: () => ({
        messages: [],
        permissionCtx: {
          check: async (tool, input, context) => {
            calls.push(['permission', tool.name, input.operation?.action || input.content || input.activeIntent, context?.autoApprove === true])
            return { allowed: true }
          },
        },
        tools,
      }),
    }))

    await handler.handle({ command: 'task', args: 'create implement task command' })
    await handler.handle({ command: 'note', args: 'write remember task state' })
    await handler.handle({ command: 'checkpoint', args: 'save checkpoint now' })

    assert.deepEqual(calls, [
      ['permission', 'Task', 'create', true],
      ['call', 'Task', 'create', 'session-tools', 'permissionCtx'],
      ['permission', 'NoteWrite', 'remember task state', true],
      ['call', 'NoteWrite', 'remember task state', 'session-tools', 'permissionCtx'],
      ['permission', 'CheckpointSave', 'checkpoint now', true],
      ['call', 'CheckpointSave', 'checkpoint now', 'session-tools', 'permissionCtx'],
    ])
    assert.equal(app.metrics.toolsRunning, 0)
    assert.deepEqual(app.messages.slice(-3).map(m => [m.kind, m.content]), [
      ['task', 'Task ok'],
      ['note', 'NoteWrite ok'],
      ['checkpoint', 'CheckpointSave ok'],
    ])
  })

  it('parses workflow and lsp slash command operations', () => {
    assert.deepEqual(parseWorkflowCommand('run verify release gate'), {
      action: 'run',
      name: 'verify release gate',
      script: 'verify release gate',
    })
    assert.deepEqual(parseWorkflowCommand('status workflow-1:general-1'), { action: 'status', run_id: 'workflow-1:general-1' })
    assert.deepEqual(parseWorkflowCommand('wait workflow-1:general-1 --timeout 5000'), { action: 'wait', run_id: 'workflow-1:general-1', timeout_ms: 5000 })
    assert.deepEqual(parseWorkflowCommand('cancel workflow-1:general-1'), { action: 'cancel', run_id: 'workflow-1:general-1' })
    assert.equal(parseWorkflowCommand('run'), null)
    assert.equal(parseWorkflowCommand('status'), null)

    assert.deepEqual(parseLspCommand('diagnostics src/index.mjs'), { action: 'diagnostics', file: 'src/index.mjs' })
    assert.deepEqual(parseLspCommand('definitions src/index.mjs 12 4'), { action: 'definitions', file: 'src/index.mjs', line: 12, column: 4 })
    assert.equal(parseLspCommand('unknown src/index.mjs'), null)
    assert.equal(parseLspCommand('diagnostics'), null)
  })

  it('parses watch slash command operations', () => {
    assert.deepEqual(parseWatchCommand(''), { action: 'status', paths: [] })
    assert.deepEqual(parseWatchCommand('start src "test fixtures"'), { action: 'start', paths: ['src', 'test fixtures'] })
    assert.deepEqual(parseWatchCommand('changes 3'), { action: 'changes', paths: [], limit: 3 })
    assert.deepEqual(parseWatchCommand('files --limit 2'), { action: 'files', paths: [], limit: 2 })
    assert.deepEqual(parseWatchCommand('stop'), { action: 'stop', paths: [] })
    assert.equal(parseWatchCommand('bad'), null)
  })

  it('starts the workspace watcher and renders recent changes in the TUI', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-watch-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(join(cwd, 'src'), { recursive: true })

    try {
      const app = makeAppStub()
      const watcher = makeFakeWatcher(cwd)
      const handler = new TUICommandHandler(makeRuntimeStub({
        cwd,
        app,
        createFileWatcher: () => watcher,
      }))

      await handler.handle({ command: 'watch', args: 'start src' })
      watcher.emit('change', { type: 'change', path: join(cwd, 'src', 'index.mjs'), relativePath: 'src/index.mjs', size: 42, timestamp: Date.now() })
      await handler.handle({ command: 'watch', args: '' })
      await handler.handle({ command: 'watch', args: 'changes 1' })
      await handler.handle({ command: 'watch', args: 'files --limit 1' })
      await handler.handle({ command: 'watcher', args: 'stop' })

      assert.deepEqual(watcher.startedRoots, [join(cwd, 'src')])
      assert.deepEqual(app.messages.map(m => [m.role, m.kind, m.content]), [
        ['system', 'watch', 'Workspace watcher started: src'],
        ['assistant', 'watch', ['Workspace watcher is running.', 'Roots: 1', 'Tracked files: 1', '', 'Recent changes:', 'change src/index.mjs 42b'].join('\n')],
        ['assistant', 'watch', 'change src/index.mjs 42b'],
        ['assistant', 'watch', 'src/index.mjs'],
        ['system', 'watch', 'Workspace watcher stopped.'],
      ])
      assert.equal(app.successes.at(-1), 'Workspace watcher stopped')
      assert.equal(watcher.stopped, true)
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('rejects invalid watch roots before starting a watcher', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-watch-reject-'))
    const cwd = join(rootDir, 'workspace')
    const outside = join(rootDir, 'outside')
    await mkdir(cwd, { recursive: true })
    await mkdir(outside, { recursive: true })
    await writeFile(join(cwd, 'file.txt'), 'not a dir', 'utf-8')

    try {
      const app = makeAppStub()
      let created = false
      const handler = new TUICommandHandler(makeRuntimeStub({
        cwd,
        app,
        createFileWatcher: () => { created = true; return makeFakeWatcher(cwd) },
      }))

      await handler.handle({ command: 'watch', args: 'start file.txt' })
      assert.equal(created, false)
      assert.match(app.messages.at(-1).content, /must be a directory/)

      await handler.handle({ command: 'watch', args: `start ${outside}` })
      assert.equal(created, false)
      assert.match(app.messages.at(-1).content, /outside (the )?workspace/i)
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('parses voice slash command operations', () => {
    assert.deepEqual(parseVoiceCommand(''), { action: 'status' })
    assert.deepEqual(parseVoiceCommand('status'), { action: 'status' })
    assert.deepEqual(parseVoiceCommand('transcribe audio.wav --lang zh --submit'), {
      action: 'transcribe',
      audioPath: 'audio.wav',
      language: 'zh',
      submit: true,
    })
    assert.deepEqual(parseVoiceCommand('file "recordings/demo clip.wav" --language en'), {
      action: 'transcribe',
      audioPath: 'recordings/demo clip.wav',
      language: 'en',
      submit: false,
    })
    assert.equal(parseVoiceCommand('transcribe'), null)
    assert.equal(parseVoiceCommand('bad audio.wav'), null)
  })

  it('transcribes voice files into the TUI without submitting by default', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-voice-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })
    await writeFile(join(cwd, 'audio.wav'), 'fake audio')

    try {
      const app = makeAppStub()
      const calls = []
      const handler = new TUICommandHandler(makeRuntimeStub({
        cwd,
        app,
        voiceInput: {
          transcribe: async (audioPath) => {
            calls.push(audioPath)
            return { text: 'fix auth flow' }
          },
        },
        handleSubmit: async () => { throw new Error('should not submit') },
      }))

      await handler.handle({ command: 'voice', args: 'transcribe audio.wav --lang zh' })

      assert.deepEqual(calls, [join(cwd, 'audio.wav')])
      assert.equal(app.toolEvents.at(-1).name, 'VoiceInput')
      assert.equal(app.toolEvents.at(-1).status, 'done')
      assert.match(app.toolEvents.at(-1).input, /"language":"zh"/)
      assert.deepEqual(app.messages.at(-1), { role: 'assistant', content: 'fix auth flow', kind: 'voice' })
      assert.equal(app.successes.at(-1), 'Voice transcribe complete')
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('can submit transcribed voice text through the TUI runtime', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-voice-submit-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })
    await writeFile(join(cwd, 'audio.wav'), 'fake audio')

    try {
      const app = makeAppStub()
      const submitted = []
      const handler = new TUICommandHandler(makeRuntimeStub({
        cwd,
        app,
        voiceInput: { transcribe: async () => ({ text: 'review checkout bug' }) },
        handleSubmit: async (text) => { submitted.push(text) },
      }))

      await handler.handle({ command: 'voice', args: 'transcribe audio.wav --submit' })

      assert.deepEqual(submitted, ['review checkout bug'])
      assert.deepEqual(app.messages.at(-1), { role: 'system', content: 'Voice transcript submitted:\nreview checkout bug', kind: 'voice' })
      assert.equal(app.successes.at(-1), 'Voice transcript submitted')
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('rejects unsafe or unsupported voice paths before transcription', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-voice-reject-'))
    const cwd = join(rootDir, 'workspace')
    const outside = join(rootDir, 'outside.wav')
    await mkdir(cwd, { recursive: true })
    await writeFile(join(cwd, 'notes.txt'), 'not audio')
    await writeFile(outside, 'fake audio')

    try {
      let called = false
      const app = makeAppStub()
      const handler = new TUICommandHandler(makeRuntimeStub({
        cwd,
        app,
        voiceInput: { transcribe: async () => { called = true; return { text: 'nope' } } },
      }))

      await handler.handle({ command: 'voice', args: `transcribe ${outside}` })
      assert.equal(called, false)
      assert.match(app.messages.at(-1).content, /outside (the )?workspace|not safe|dangerous/i)

      await handler.handle({ command: 'voice', args: 'transcribe notes.txt' })
      assert.equal(called, false)
      assert.deepEqual(app.messages.at(-1), { role: 'assistant', content: 'Unsupported audio file type: .txt', kind: 'voice' })
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('routes workflow and lsp commands through runtime tools', async () => {
    const app = makeAppStub()
    const calls = []
    const tools = ['Workflow', 'LSP'].map(name => ({
      name,
      call: async (input, context) => {
        calls.push(['call', name, input.operation?.action || input.action, context.sessionId, context.permissionCtx ? 'permissionCtx' : 'missing'])
        return { output: `${name} ok` }
      },
    }))
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      currentSession: { id: 'session-workflow-lsp' },
      getEngine: () => ({
        messages: [],
        permissionCtx: {
          check: async (tool, input, context) => {
            calls.push(['permission', tool.name, input.operation?.action || input.action, context?.autoApprove === true])
            return { allowed: true }
          },
        },
        tools,
      }),
    }))

    await handler.handle({ command: 'workflow', args: 'run verify release gate' })
    await handler.handle({ command: 'lsp', args: 'diagnostics src/index.mjs' })

    assert.deepEqual(calls, [
      ['permission', 'Workflow', 'run', true],
      ['call', 'Workflow', 'run', 'session-workflow-lsp', 'permissionCtx'],
      ['permission', 'LSP', 'diagnostics', false],
      ['call', 'LSP', 'diagnostics', 'session-workflow-lsp', 'permissionCtx'],
    ])
    assert.equal(app.metrics.toolsRunning, 0)
    assert.deepEqual(app.messages.slice(-2).map(m => [m.kind, m.content]), [
      ['workflow', 'Workflow ok'],
      ['lsp', 'LSP ok'],
    ])
  })

  it('parses skill, mcp, and worktree slash command operations', () => {
    assert.deepEqual(parseSkillCommand('', 'session-1'), { action: 'list', query: '' })
    assert.deepEqual(parseSkillCommand('search git'), { action: 'search', query: 'git' })
    assert.deepEqual(parseSkillCommand('run review src'), { action: 'run', skill: 'review', args: 'src' })
    assert.deepEqual(parseSkillCommand('commit staged'), { action: 'run', skill: 'commit', args: 'staged' })
    assert.equal(parseSkillCommand('run'), null)

    assert.deepEqual(parseMcpCommand(''), { action: 'status', server: null })
    assert.deepEqual(parseMcpCommand('tools git'), { action: 'tools', server: 'git' })
    assert.deepEqual(parseMcpCommand('connect github'), { action: 'connect', server: 'github' })
    assert.deepEqual(parseMcpCommand('disconnect github'), { action: 'disconnect', server: 'github' })
    assert.equal(parseMcpCommand('connect'), null)
    assert.equal(parseMcpCommand('bad'), null)

    assert.deepEqual(parseWorktreeCommand('', 'session-1'), { action: 'list' })
    assert.deepEqual(parseWorktreeCommand('get wt_1', 'session-1'), { action: 'get', id: 'wt_1' })
    assert.deepEqual(parseWorktreeCommand('session', 'session-1'), { action: 'session', sessionId: 'session-1' })
    assert.equal(parseWorktreeCommand('get', 'session-1'), null)

    assert.match(renderMcpStatus({ git: { status: 'connected', type: 'local', toolCount: 2 } }), /git\s+connected\s+local\s+tools:2/)
    assert.match(renderWorktrees([{ id: 'wt_1', exists: true, branch: 'worktree/wt_1', sessionId: 'session-1', path: 'D:/tmp/wt_1' }]), /wt_1\s+ok\s+worktree\/wt_1\s+session-1/)
  })

  it('parses, applies, and renders persistent permission rules', () => {
    assert.deepEqual(parsePermissionCommand(''), { action: 'list' })
    assert.deepEqual(parsePermissionCommand('list --global'), { action: 'list', scope: 'global' })
    assert.deepEqual(parsePermissionCommand('auto'), { action: 'mode', mode: 'auto' })
    assert.deepEqual(parsePermissionCommand('add Bash "echo hi > out.txt" allow --global'), {
      action: 'add',
      tool: 'bash',
      pattern: 'echo hi > out.txt',
      ruleAction: 'allow',
      scope: 'global',
    })
    assert.deepEqual(parsePermissionCommand('set Bash "echo hi > out.txt" deny --project'), {
      action: 'set',
      tool: 'bash',
      pattern: 'echo hi > out.txt',
      ruleAction: 'deny',
      scope: 'project',
    })
    assert.deepEqual(parsePermissionCommand('update Bash "echo hi > out.txt" ask'), {
      action: 'set',
      tool: 'bash',
      pattern: 'echo hi > out.txt',
      ruleAction: 'ask',
      scope: 'project',
    })
    assert.deepEqual(parsePermissionCommand('delete Bash "echo hi > out.txt" --project'), {
      action: 'delete',
      tool: 'bash',
      pattern: 'echo hi > out.txt',
      scope: 'project',
    })
    assert.equal(parsePermissionCommand('add Bash'), null)

    const config = applyPermissionRuleConfig({ permission: { bash: { 'git *': 'allow' } } }, {
      tool: 'bash',
      pattern: 'echo hi > out.txt',
      ruleAction: 'ask',
    })
    assert.deepEqual(config.permission, { bash: { 'git *': 'allow', 'echo hi > out.txt': 'ask' } })
    assert.match(renderPermissionRules(config.permission), /bash\s+echo hi > out\.txt\s+ask/)

    const deleted = deletePermissionRuleConfig(config, { tool: 'bash', pattern: 'echo hi > out.txt' })
    assert.equal(deleted.removed, true)
    assert.deepEqual(deleted.config.permission, { bash: { 'git *': 'allow' } })
  })

  it('persists project permission rules and refreshes the active permission context', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-permission-rule-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })

    try {
      const app = makeAppStub()
      const permissionCtx = new PermissionContext('default', { cwd })
      const engine = {
        messages: [],
        permissionCtx,
        tools: [{ name: 'Bash', isReadOnly: () => false }],
      }
      const runtime = makeRuntimeStub({
        cwd,
        app,
        config: {},
        engine,
        getEngine: () => engine,
        updatePermissionConfig: TUIRuntime.prototype.updatePermissionConfig,
        refreshTools: () => {},
      })
      runtime._assembleRuntimeTools = () => engine.tools
      const handler = new TUICommandHandler(runtime)

      await handler.handle({ command: 'permissions', args: 'add Bash "echo hi > out.txt" allow' })

      const stored = JSON.parse(readFileSync(join(cwd, '.cc', 'cc.json'), 'utf-8'))
      assert.deepEqual(stored.permission, { bash: { 'echo hi > out.txt': 'allow' } })
      assert.equal(runtime.config.permission.bash['echo hi > out.txt'], 'allow')
      assert.equal(app.messages.at(-1).kind, 'settings')
      const decision = await permissionCtx.check({ name: 'Bash', isReadOnly: () => false }, { command: 'echo hi > out.txt' })
      assert.equal(decision.allowed, false)
      assert.equal(decision.reason, 'bash_ask')
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('updates project permission rules explicitly with set and refreshes the active permission context', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-permission-set-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })

    try {
      const app = makeAppStub()
      const permissionCtx = new PermissionContext('default', { cwd })
      const engine = {
        messages: [],
        permissionCtx,
        tools: [{ name: 'Bash', isReadOnly: () => false }],
      }
      const runtime = makeRuntimeStub({
        cwd,
        app,
        config: {},
        engine,
        getEngine: () => engine,
        updatePermissionConfig: TUIRuntime.prototype.updatePermissionConfig,
      })
      runtime._assembleRuntimeTools = () => engine.tools
      const handler = new TUICommandHandler(runtime)

      await handler.handle({ command: 'permissions', args: 'add Bash "git status" allow' })
      await handler.handle({ command: 'permissions', args: 'set Bash "git status" deny' })

      const stored = JSON.parse(readFileSync(join(cwd, '.cc', 'cc.json'), 'utf-8'))
      assert.deepEqual(stored.permission, { bash: { 'git status': 'deny' } })
      assert.equal(runtime.config.permission.bash['git status'], 'deny')
      assert.match(app.messages.at(-1).content, /Permission rule updated \(project\): bash git status -> deny/)
      const decision = await permissionCtx.check({ name: 'Bash', isReadOnly: () => true }, { command: 'git status' })
      assert.equal(decision.allowed, false)
      assert.equal(decision.reason, 'config_deny')
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('deletes project permission rules and refreshes the active permission context', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-permission-delete-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(cwd, { recursive: true })

    try {
      const app = makeAppStub()
      const permissionCtx = new PermissionContext('default', { cwd })
      const engine = {
        messages: [],
        permissionCtx,
        tools: [{ name: 'Bash', isReadOnly: () => false }],
      }
      const runtime = makeRuntimeStub({
        cwd,
        app,
        config: {},
        engine,
        getEngine: () => engine,
        updatePermissionConfig: TUIRuntime.prototype.updatePermissionConfig,
      })
      runtime._assembleRuntimeTools = () => engine.tools
      const handler = new TUICommandHandler(runtime)

      await handler.handle({ command: 'permissions', args: 'add Bash "echo hi > out.txt" allow' })
      await handler.handle({ command: 'permissions', args: 'delete Bash "echo hi > out.txt"' })

      const stored = JSON.parse(readFileSync(join(cwd, '.cc', 'cc.json'), 'utf-8'))
      assert.deepEqual(stored.permission, {})
      assert.deepEqual(runtime.config.permission, {})
      assert.match(app.messages.at(-1).content, /Permission rule deleted \(project\): bash echo hi > out\.txt/)
      const decision = await permissionCtx.check({ name: 'Bash', isReadOnly: () => false }, { command: 'echo hi > out.txt' })
      assert.equal(decision.allowed, false)
      assert.notEqual(decision.reason, 'permission_rule')
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('lists scoped permission config without creating config directories', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-permission-list-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(join(cwd, '.cc'), { recursive: true })
    await writeFile(join(cwd, '.cc', 'cc.json'), JSON.stringify({ permission: { bash: { 'git *': 'allow' } } }), 'utf-8')

    try {
      const app = makeAppStub()
      const handler = new TUICommandHandler(makeRuntimeStub({ cwd, app, config: { permission: { bash: { 'echo *': 'deny' } } } }))

      await handler.handle({ command: 'permissions', args: 'list --project' })

      assert.match(app.messages.at(-1).content, /Configured rules \(project config\):/)
      assert.match(app.messages.at(-1).content, /bash\s+git \*\s+allow/)
      assert.doesNotMatch(app.messages.at(-1).content, /echo \*/)

      const missingRoot = join(rootDir, 'missing-workspace')
      const missingApp = makeAppStub()
      const missingHandler = new TUICommandHandler(makeRuntimeStub({ cwd: missingRoot, app: missingApp, config: {} }))
      await missingHandler.handle({ command: 'permissions', args: 'list --project' })
      assert.equal(existsSync(join(missingRoot, '.cc')), false)
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('does not overwrite malformed permission config files', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-bad-permission-config-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(join(cwd, '.cc'), { recursive: true })
    const configPath = join(cwd, '.cc', 'cc.json')
    await writeFile(configPath, '{ bad json', 'utf-8')

    try {
      const app = makeAppStub()
      const handler = new TUICommandHandler(makeRuntimeStub({ cwd, app, config: {} }))

      await handler.handle({ command: 'permissions', args: 'add Bash "echo hi > out.txt" allow' })

      assert.equal(readFileSync(configPath, 'utf-8'), '{ bad json')
      assert.match(app.errors.at(-1), /Failed to parse config file/)
      assert.match(app.messages.at(-1).content, /Command error: Failed to parse config file/)
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('routes skill runs through the active Skill tool and lists skills from the registry', async () => {
    const app = makeAppStub()
    const calls = []
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      getEngine: () => ({
        messages: [],
        permissionCtx: {
          check: async (tool, input, context) => {
            calls.push(['permission', tool.name, input.skill, context?.autoApprove === true])
            return { allowed: true }
          },
        },
        tools: [{
          name: 'Skill',
          call: async (input, context) => {
            calls.push(['call', input.skill, input.args, context.permissionCtx ? 'permissionCtx' : 'missing'])
            return { output: 'Skill ok' }
          },
        }],
      }),
    }))

    await handler.handle({ command: 'skill', args: 'run review src' })
    await handler.handle({ command: 'skills', args: 'search review' })

    assert.deepEqual(calls, [
      ['permission', 'Skill', 'review', true],
      ['call', 'review', 'src', 'permissionCtx'],
    ])
    assert.deepEqual(app.messages.at(-2), { role: 'assistant', content: 'Skill ok', kind: 'skill' })
    assert.match(app.messages.at(-1).content, /\/review/)
  })

  it('renders plugin and worktree management surfaces without model calls', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-surfaces-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(join(cwd, '.cc', 'plugins', 'echo'), { recursive: true })
    await mkdir(join(cwd, '.cc', 'worktrees', 'wt_one'), { recursive: true })
    await writeFile(join(cwd, '.cc', 'plugins', 'echo', 'plugin.json'), JSON.stringify({ name: 'echo', version: '1.0.0' }), 'utf-8')
    await writeFile(join(cwd, '.cc', 'plugins', 'echo', 'index.mjs'), 'export const hooks = {}\n', 'utf-8')
    await writeFile(join(cwd, '.cc', 'worktrees', 'wt_one', 'worktree.json'), JSON.stringify({
      id: 'wt_one',
      path: join(cwd, '.cc', 'worktrees', 'wt_one'),
      branch: 'worktree/wt_one',
      sessionId: 'session-surfaces',
      createdAt: Date.now(),
    }), 'utf-8')

    try {
      const app = makeAppStub()
      const handler = new TUICommandHandler(makeRuntimeStub({ cwd, app, currentSession: { id: 'session-surfaces' } }))

      await handler.handle({ command: 'plugins', args: '' })
      await handler.handle({ command: 'worktree', args: 'list' })

      assert.match(app.messages.at(-2).content, /echo\s+1\.0\.0/)
      assert.equal(app.sidebarSections.at(-1).id, 'plugins')
      assert.equal(app.sidebarSections.at(-1).items.find(item => item.label === 'loaded').value, '1')
      assert.match(app.messages.at(-1).content, /wt_one\s+ok\s+worktree\/wt_one\s+session-surfaces/)
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('renders plugin load failures without crashing the TUI command surface', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-plugin-error-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(join(cwd, '.cc', 'plugins', 'broken'), { recursive: true })
    await writeFile(join(cwd, '.cc', 'plugins', 'broken', 'plugin.json'), '{bad json', 'utf-8')

    try {
      const app = makeAppStub()
      const handler = new TUICommandHandler(makeRuntimeStub({ cwd, app }))

      await handler.handle({ command: 'plugins', args: '' })

      assert.match(app.messages.at(-1).content, /Plugin runtime: error/)
      assert.match(app.messages.at(-1).content, /Failed to parse project plugin manifest/)
      assert.equal(app.sidebarSections.at(-1).items.find(item => item.label === 'status').value, 'error')
      assert.deepEqual(app.errors, ['Plugin runtime loaded with warnings'])
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('lists and runs plugin-owned TUI actions through the command handler', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-plugin-action-'))
    const cwd = join(rootDir, 'workspace')
    await mkdir(join(cwd, '.cc', 'plugins', 'panel'), { recursive: true })
    await writeFile(join(cwd, '.cc', 'plugins', 'panel', 'plugin.json'), JSON.stringify({ name: 'panel', version: '1.0.0' }), 'utf-8')
    await writeFile(join(cwd, '.cc', 'plugins', 'panel', 'index.mjs'), `
      export const tui = {
        sidebarSections: [{
          id: 'status',
          title: 'Panel',
          items: [{ label: 'state', value: 'ready', tone: 'success' }]
        }],
        actions: [{
          name: 'ping',
          description: 'Ping from TUI',
          handler: async ({ args, context }) => 'pong ' + args + ' ' + (context.runtime ? 'runtime' : 'no-runtime')
        }]
      }
    `, 'utf-8')

    try {
      const app = makeAppStub()
      const handler = new TUICommandHandler(makeRuntimeStub({ cwd, app }))

      await handler.handle({ command: 'plugin', args: 'actions' })

      assert.match(app.messages.at(-1).content, /panel\.ping\s+Ping from TUI/)
      assert.equal(app.sidebarSections.some(section => section.id === 'plugin-panel-status'), true)
      assert.equal(app.sidebarSections.find(section => section.id === 'plugins').items.find(item => item.label === 'actions').value, '1')

      await handler.handle({ command: 'plugin', args: 'run panel.ping hello' })

      assert.equal(app.messages.at(-1).content, 'pong hello runtime')
      assert.equal(app.successes.at(-1), 'Plugin action completed: panel.ping')
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('inspects MCP status and refreshes runtime tools after explicit connect', async () => {
    const app = makeAppStub()
    const events = []
    const manager = {
      status: { local: { status: 'unknown', type: 'local', toolCount: 0 } },
      getStatus() { return this.status },
      getServerStatus(name) { return this.status[name] },
      getAllTools() { return this.status.local.status === 'connected' ? [{ name: 'mcp__local__echo', description: 'echo', mcpInfo: { serverName: 'local' }, isReadOnly: () => true }] : [] },
      async connect(name) { events.push(`connect:${name}`); this.status[name] = { status: 'connected', type: 'local', toolCount: 1 } },
      async disconnect(name) { events.push(`disconnect:${name}`); this.status[name] = { status: 'disconnected', type: 'local', toolCount: 0 } },
    }
    const runtime = makeRuntimeStub({
      app,
      mcpManager: manager,
      _loadMCPConfig: () => { events.push('load-config') },
      refreshTools: () => { events.push('refresh-tools') },
    })
    const handler = new TUICommandHandler(runtime)

    await handler.handle({ command: 'mcp', args: '' })
    await handler.handle({ command: 'mcp', args: 'connect local' })
    await handler.handle({ command: 'mcp', args: 'tools local' })

    assert.deepEqual(events, ['load-config', 'load-config', 'connect:local', 'refresh-tools', 'load-config'])
    assert.match(app.messages.at(-3).content, /local\s+unknown/)
    assert.match(app.messages.at(-2).content, /local\s+connected\s+local\s+tools:1/)
    assert.match(app.messages.at(-1).content, /mcp__local__echo\s+read/)
  })

  it('exports session JSON after awaiting the session bridge', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-command-'))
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
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-export-boundary-'))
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
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-init-'))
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

  it('reports redo and vim availability honestly', () => {
    const app = makeAppStub()
    const handler = new TUICommandHandler(makeRuntimeStub({ app }))

    handler.redo()
    handler.vim()

    // redo 消息保持精确；vim 消息内容较长且会演进，用 match 断言关键短语。
    const msgs = app.messages.map(m => [m.role, m.kind, m.content])
    assert.equal(msgs.length, 2)
    assert.equal(msgs[0][0], 'assistant')
    assert.equal(msgs[0][1], 'history')
    assert.match(msgs[0][2], /Redo is not available/)
    assert.equal(msgs[1][0], 'assistant')
    assert.equal(msgs[1][1], 'settings')
    assert.match(msgs[1][2], /Vim keybindings .* are not enabled/)
    assert.match(msgs[1][2], /readline\/emacs style/)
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

  it('sets, shows, and clears reactive goals from the TUI command surface', async () => {
    const app = makeAppStub()
    const engine = {
      goal: null,
      messages: [],
      tools: [],
      setGoal(condition) { this.goal = { condition, react: 0 } },
      getGoal() { return this.goal },
      clearGoal() { this.goal = null },
    }
    let persisted = 0
    const handler = new TUICommandHandler(makeRuntimeStub({
      app,
      getEngine: () => engine,
      persist: async () => { persisted++ },
    }))

    await handler.handle({ command: 'goal', args: 'ship with tests passing' })
    await handler.handle({ command: 'goal', args: '' })
    await handler.handle({ command: 'goal', args: 'off' })

    assert.equal(engine.goal, null)
    assert.equal(persisted, 2)
    assert.deepEqual(app.successes, ['Goal set', 'Goal cleared'])
    assert.match(app.messages.at(-3).content, /Goal set: ship with tests passing/)
    assert.match(app.messages.at(-2).content, /Active goal: ship with tests passing/)
    assert.match(app.messages.at(-1).content, /Goal cleared/)
  })
})

function makeLayoutAppStub({ mascot }) {
  return {
    input: {
      maxHeight: 5,
      lines: [''],
      placeholder: 'Ask',
      getText: () => '',
    },
    suggestions: { visible: false, items: [] },
    dialog: { visible: false, options: [] },
    spinner: { visible: false, render: () => '' },
    statusBar: { setBounds() {}, render: () => '' },
    mascot,
    messages: [],
    liveAssistant: '',
    version: 'test',
    provider: null,
    sessionId: null,
    metrics: {},
    model: 'test-model',
    mode: 'build',
    permissionMode: 'default',
  }
}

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

function makeTUIRuntimeForSubmit({ app = makeAppStub(), events = [], engine = null } = {}) {
  const runtime = Object.create(TUIRuntime.prototype)
  const resolvedEngine = engine || {
    stats: { totalInputTokens: 1, totalOutputTokens: 2, totalCostUSD: 0 },
    getStats: () => ({ totalInputTokens: 1, totalOutputTokens: 2, totalCostUSD: 0 }),
    getContextStatus: () => ({ percent: 0, compactCount: 0 }),
    submitMessage: async function* () {
      for (const event of events) yield event
    },
  }
  Object.assign(runtime, {
    cwd: root,
    app,
    inputProcessor: {
      parse: async (text) => String(text || '').trimStart().startsWith('!')
        ? { type: 'shell', command: String(text).trimStart().slice(1).trim(), raw: String(text).trim() }
        : { type: 'prompt', content: text },
    },
    resolved: { model: 'test-model', providerKey: 'test', provider: { name: 'Test Provider' } },
    config: {},
    currentSession: { id: 'session-test' },
    persist: () => true,
    getEngine: () => resolvedEngine,
  })
  return runtime
}

function makeFakeWatcher(cwd) {
  const watcher = new EventEmitter()
  watcher._running = false
  watcher.startedRoots = []
  watcher.stopped = false
  watcher.watchers = new Map()
  watcher.files = new Map()
  watcher.start = async (roots) => {
    watcher._running = true
    watcher.startedRoots = roots
    watcher.watchers = new Map(roots.map(root => [root, { close() {} }]))
    watcher.files = new Map([[join(cwd, 'src', 'index.mjs'), { path: join(cwd, 'src', 'index.mjs'), relativePath: 'src/index.mjs', size: 42 }]])
  }
  watcher.stop = async () => {
    watcher._running = false
    watcher.stopped = true
    watcher.watchers.clear()
  }
  watcher.getFiles = () => [...watcher.files.keys()]
  return watcher
}

function makeAppStub() {
  return {
    messages: [],
    successes: [],
    errors: [],
    assistantFinished: [],
    liveAssistant: '',
    liveThinking: '',
    toolEvents: [],
    sidebarSections: [],
    _toolSeq: 0,
    metrics: { toolsRunning: 0, toolsDone: 0, lastEvent: 'Ready' },
    inputText: '',
    addMessage(role, content, options = {}) {
      this.messages.push({ role, content: String(content || ''), kind: options.kind })
    },
    appendAssistantDelta(text) { this.liveAssistant += text || ''; this.metrics.lastEvent = 'Streaming response' },
    appendPromptText(text, options = {}) {
      this.inputText = this.inputText ? `${this.inputText} ${text}` : String(text || '')
      this.metrics.lastEvent = options.submit ? 'Prompt appended and submitted' : 'Prompt appended'
      return this.inputText
    },
    finishAssistantMessage(options = {}) {
      this.assistantFinished.push(options)
      const text = this.liveAssistant.trimEnd()
      this.liveAssistant = ''
      if (text) this.addMessage('assistant', text, options)
    },
    showThinking(message) { this.metrics.lastEvent = message },
    // D3：中断状态（区分于 markError）。
    markCancelled(message) { this.metrics.lastEvent = message },
    // D5：流式思考块（推理）累积与沉淀。
    appendThinkingDelta(text) { this.liveThinking = (this.liveThinking || '') + (text || ''); this.metrics.lastEvent = 'Thinking' },
    finishThinkingMessage() {
      const text = (this.liveThinking || '').trimEnd()
      this.liveThinking = ''
      if (text) this.addMessage('assistant', text, { kind: 'thinking' })
    },
    clearMessages() { this.messages = [] },
    appendSidebarSection(section) {
      this.sidebarSections = [...this.sidebarSections.filter(item => item.id !== section.id), section]
      return section
    },
    startActivity(message) { this.metrics.lastEvent = message },
    startTool(message, details = {}) {
      this.metrics.toolsRunning++
      this.metrics.lastEvent = message
      const event = {
        id: ++this._toolSeq,
        name: details.name || message,
        status: 'running',
        input: details.input ? JSON.stringify(details.input) : '',
        rawInput: details.input ? JSON.stringify(details.input) : '',
        output: '',
        rawOutput: '',
        startedAt: Date.now(),
        durationMs: null,
      }
      this.toolEvents.push(event)
      return event.id
    },
    finishTool(message, details = {}) {
      this.metrics.toolsRunning = Math.max(0, this.metrics.toolsRunning - 1)
      this.metrics.toolsDone++
      this.metrics.lastEvent = message
      const event = this.toolEvents.find(item => item.id === details.id) || this.toolEvents.at(-1)
      if (event) {
        event.status = details.status || (/fail|error|denied/i.test(message) ? 'failed' : 'done')
        if (details.input !== undefined) {
          event.input = JSON.stringify(details.input)
          event.rawInput = JSON.stringify(details.input)
        }
        event.output = details.result || details.output || ''
        event.rawOutput = details.result || details.output || ''
        event.durationMs = 0
      }
    },
    markSuccess(message) { this.successes.push(message); this.metrics.lastEvent = message },
    markError(message) { this.errors.push(message); this.metrics.lastEvent = message },
    updateMetrics(patch = {}) { this.metrics = { ...this.metrics, ...patch } },
  }
}
