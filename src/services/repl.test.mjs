import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REPL, listEditableTurns, renderEngineStatusEvent, renderWorkerEvent } from './repl.mjs'
import { BUILTIN_COMMANDS } from '../tui/CommandCatalog.mjs'
import { deleteTurnFromMessages } from '../query/turns.mjs'
import { SessionManager } from '../session/SessionManager.mjs'
import { SessionRuntimeBridge } from '../session/SessionRuntimeBridge.mjs'

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

describe('REPL runtime status rendering', () => {
  it('implements every shared slash command in the interactive REPL', () => {
    for (const command of BUILTIN_COMMANDS) {
      assert.equal(typeof REPL.prototype[command.method], 'function', `/${command.name} should implement ${command.method}`)
    }
  })

  it('renders terminal and warning engine events for interactive users', () => {
    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'context_blocked',
      data: { message: 'Context too large' },
    })), /Context blocked: Context too large/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'compact_failed',
      data: {},
    })), /Context compaction failed/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'aborted',
      data: { reason: 'user interrupt' },
    })), /Turn cancelled: user interrupt/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'max_turns_reached',
      data: { maxTurns: 5 },
    })), /Max turns reached: 5/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'goal_continue',
      data: { reason: 'needs verification' },
    })), /Continuing goal: needs verification/)
  })

  it('ignores engine events that do not need direct REPL status lines', () => {
    assert.equal(renderEngineStatusEvent({ type: 'usage', data: {} }), null)
    assert.equal(renderEngineStatusEvent({ type: 'text_delta', data: { text: 'hello' } }), null)
  })

  it('renders cancelled worker lifecycle events distinctly', () => {
    const rendered = stripAnsi(renderWorkerEvent('cancelled', {
      actorId: 'actor-1',
      error: 'parent aborted',
    }))
    assert.match(rendered, /\[worker\] actor-1 cancelled: parent aborted/)
  })

  it('keeps REPL theme and vim commands aligned with the product TUI surface', async () => {
    const repl = makeReplCommandInstance({ theme: 'terminal', vimMode: false })

    const themeOutput = await captureConsole(() => repl.cmdTheme('dark'))
    assert.equal(repl.theme, 'terminal')
    assert.match(stripAnsi(themeOutput), /Theme: terminal/)

    const unknownOutput = await captureConsole(() => repl.cmdTheme('light'))
    assert.equal(repl.theme, 'terminal')
    assert.match(stripAnsi(unknownOutput), /Unknown theme: light/)
    assert.match(stripAnsi(unknownOutput), /terminal, mono, contrast/)

    const vimOutput = await captureConsole(() => repl.cmdVim())
    assert.equal(repl.vimMode, false)
    assert.match(stripAnsi(vimOutput), /Vim key mode is not enabled/)
  })

  it('sets, shows, and clears reactive goals in the REPL', async () => {
    const engine = {
      goal: null,
      setGoal(condition) { this.goal = { condition, react: 0 } },
      getGoal() { return this.goal },
      clearGoal() { this.goal = null },
    }
    let persisted = 0
    const repl = makeReplCommandInstance({
      engine,
      persistSession: async () => { persisted++ },
    })

    const setOutput = await captureConsole(() => repl.cmdGoal('ship reliably'))
    const showOutput = await captureConsole(() => repl.cmdGoal(''))
    const clearOutput = await captureConsole(() => repl.cmdGoal('off'))

    assert.equal(engine.goal, null)
    assert.equal(persisted, 2)
    assert.match(stripAnsi(setOutput), /Goal set: ship reliably/)
    assert.match(stripAnsi(showOutput), /Active goal: ship reliably/)
    assert.match(stripAnsi(clearOutput), /Goal cleared/)
  })

  it('routes coordinator commands through the REPL runtime tool path', async () => {
    const calls = []
    const engine = {
      messages: [],
      model: 'test-model',
      providerKey: 'test',
      provider: { name: 'Test Provider' },
      runtimeConfig: { provider: 'test' },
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
    }
    const repl = makeReplCommandInstance({
      engine,
      sessionId: 'session-repl',
      cwd: 'D:\\workspace',
    })

    const output = await captureConsole(() => repl.cmdCoordinator('audit src --agent Explore --no-arbitrate --no-auto-route'))

    assert.deepEqual(calls, [
      ['permission', 'Coordinator', 'audit src', true],
      ['call', 'Explore', true, false, false, 'session-repl', 'session-repl', 'permissionCtx'],
    ])
    assert.match(stripAnsi(output), /Coordinator dispatch:/)
    assert.match(stripAnsi(output), /Coordinator ok/)
  })

  it('transcribes voice files in the REPL and can submit the transcript', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-voice-'))
    const cwd = join(root, 'workspace')
    await mkdir(cwd, { recursive: true })
    await writeFile(join(cwd, 'audio.wav'), 'fake audio')

    try {
      const calls = []
      const submitted = []
      const repl = makeReplCommandInstance({
        cwd,
        voiceInput: {
          transcribe: async (audioPath) => {
            calls.push(audioPath)
            return { text: 'tighten error handling' }
          },
        },
        runAgent: async (text) => { submitted.push(text) },
      })

      const output = await captureConsole(() => repl.cmdVoice('transcribe audio.wav --lang zh'))
      assert.deepEqual(calls, [join(cwd, 'audio.wav')])
      assert.match(stripAnsi(output), /Voice transcript:/)
      assert.match(stripAnsi(output), /tighten error handling/)

      const submitOutput = await captureConsole(() => repl.cmdVoice('transcribe audio.wav --submit'))
      assert.deepEqual(submitted, ['tighten error handling'])
      assert.match(stripAnsi(submitOutput), /\[voice submitted\]/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reports REPL voice status and rejects unsupported files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-voice-reject-'))
    const cwd = join(root, 'workspace')
    await mkdir(cwd, { recursive: true })
    await writeFile(join(cwd, 'notes.txt'), 'not audio')

    try {
      let called = false
      const repl = makeReplCommandInstance({
        cwd,
        voiceInput: { transcribe: async () => { called = true; return { text: 'nope' } } },
      })

      const statusOutput = await captureConsole(() => repl.cmdVoice(''))
      assert.match(stripAnsi(statusOutput), /Voice file transcription is available/)

      const rejectOutput = await captureConsole(() => repl.cmdVoice('transcribe notes.txt'))
      assert.equal(called, false)
      assert.match(stripAnsi(rejectOutput), /Unsupported audio file type: \.txt/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('starts the workspace watcher in the REPL and renders tracked changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-watch-'))
    const cwd = join(root, 'workspace')
    await mkdir(join(cwd, 'src'), { recursive: true })

    try {
      const watcher = makeFakeWatcher(cwd)
      const repl = makeReplCommandInstance({ cwd, createFileWatcher: () => watcher })

      const startOutput = await captureConsole(() => repl.cmdWatch('start src'))
      watcher.emit('change', { type: 'change', path: join(cwd, 'src', 'index.mjs'), relativePath: 'src/index.mjs', size: 42, timestamp: Date.now() })
      const statusOutput = await captureConsole(() => repl.cmdWatch(''))
      const changesOutput = await captureConsole(() => repl.cmdWatch('changes 1'))
      const filesOutput = await captureConsole(() => repl.cmdWatch('files --limit 1'))
      const stopOutput = await captureConsole(() => repl.cmdWatch('stop'))

      assert.deepEqual(watcher.startedRoots, [join(cwd, 'src')])
      assert.match(stripAnsi(startOutput), /\[watch\] started: src/)
      assert.match(stripAnsi(statusOutput), /Workspace watcher is running/)
      assert.match(stripAnsi(statusOutput), /change src\/index\.mjs 42b/)
      assert.match(stripAnsi(changesOutput), /change src\/index\.mjs 42b/)
      assert.match(stripAnsi(filesOutput), /src\/index\.mjs/)
      assert.match(stripAnsi(stopOutput), /\[watch\] stopped/)
      assert.equal(watcher.stopped, true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects invalid REPL watch roots before creating a watcher', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-watch-reject-'))
    const cwd = join(root, 'workspace')
    const outside = join(root, 'outside')
    await mkdir(cwd, { recursive: true })
    await mkdir(outside, { recursive: true })
    await writeFile(join(cwd, 'file.txt'), 'not a dir', 'utf-8')

    try {
      let created = false
      const repl = makeReplCommandInstance({
        cwd,
        createFileWatcher: () => { created = true; return makeFakeWatcher(cwd) },
      })

      const fileOutput = await captureConsole(() => repl.cmdWatch('start file.txt'))
      assert.equal(created, false)
      assert.match(stripAnsi(fileOutput), /must be a directory/)

      const outsideOutput = await captureConsole(() => repl.cmdWatch(`start ${outside}`))
      assert.equal(created, false)
      assert.match(stripAnsi(outsideOutput), /outside (the )?workspace/i)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('lists only real user prompt turns for history editing', () => {
    const turns = listEditableTurns([
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'inspect package file' }] },
      { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'FileRead', input: {} }] },
      { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'package data' }] },
      { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'package inspected' }] },
      { type: 'user', role: 'user', content: [{ type: 'text', text: 'next prompt' }] },
    ], 80)

    assert.deepEqual(turns, [
      { num: 1, idx: 0, text: 'inspect package file' },
      { num: 2, idx: 4, text: 'next prompt' },
    ])
  })
})

describe('REPL history editing persistence', () => {
  it('persists after deleting selected editable turns', async () => {
    let persistCount = 0
    const repl = makeReplCommandInstance({
      selectList: async () => [0],
      confirm: async () => true,
      persistSession: async () => { persistCount++ },
      engine: {
        messages: sampleToolTurnMessages(),
        deleteTurn(turn) { return deleteTurnFromMessages(this.messages, turn) },
      },
    })

    await withMutedConsole(() => repl.cmdDelete())

    assert.equal(persistCount, 1)
    assert.deepEqual(repl.engine.messages.map(message => message.content[0].type), ['text'])
    assert.equal(repl.engine.messages[0].content[0].text, 'second prompt')
  })

  it('persists after rewinding before a selected editable turn', async () => {
    let persistCount = 0
    const repl = makeReplCommandInstance({
      selectList: async () => [1],
      persistSession: async () => { persistCount++ },
      engine: { messages: sampleToolTurnMessages() },
    })

    await withMutedConsole(() => repl.cmdRewind())

    assert.equal(persistCount, 1)
    assert.equal(repl.engine.messages.length, 4)
    assert.equal(repl.engine.messages[2].content[0].type, 'tool_result')
  })
})

describe('REPL session branching', () => {
  it('forks the persisted session and switches runtime state to the fork', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-branch-'))
    const cwd = join(root, 'workspace')
    const bridge = new SessionRuntimeBridge({ cwd, manager: new SessionManager({ dataDir: root, cwd }).init() })
    const original = bridge.start({ title: 'Original REPL Session' })
    const engine = makeRuntimeEngine({
      sessionId: original.id,
      compactSummary: 'older compact summary',
      messages: sampleToolTurnMessages(),
    })
    const repl = makeReplCommandInstance({
      currentSession: original,
      sessionBridge: bridge,
      sessionId: original.id,
      engine,
      currentConv: { id: original.id, title: original.title, messages: [] },
    })

    try {
      await withMutedConsole(() => repl.cmdBranch())

      assert.notEqual(repl.currentSession.id, original.id)
      assert.equal(repl.currentSession.metadata.forkedFrom, original.id)
      assert.equal(repl.sessionBridge.session.id, repl.currentSession.id)
      assert.equal(repl.engine.sessionId, repl.currentSession.id)
      assert.equal(repl.engine.compactSummary, 'older compact summary')
      assert.deepEqual(repl.engine.messages.map(message => message.content[0].type), [
        'text', 'tool_use', 'tool_result', 'text', 'text',
      ])

      const restoredOriginal = bridge.loadMessages(original.id)
      const restoredFork = bridge.loadMessages(repl.currentSession.id)
      assert.equal(restoredOriginal.compactSummary, 'older compact summary')
      assert.equal(restoredFork.compactSummary, 'older compact summary')
      assert.equal(restoredFork.messages.at(-1).content[0].text, 'second prompt')
    } finally {
      bridge.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('REPL export path boundaries', () => {
  it('exports markdown inside the workspace without temporary file leftovers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-export-'))
    const cwd = join(root, 'workspace')
    await mkdir(cwd, { recursive: true })
    const repl = makeReplCommandInstance({
      cwd,
      engine: makeRuntimeEngine({
        model: 'test-model',
        messages: [{ type: 'user', role: 'user', content: [{ type: 'text', text: 'hello export' }] }],
      }),
    })

    try {
      await withMutedConsole(() => repl.cmdExport('session.md'))

      const exported = await readFile(join(cwd, 'session.md'), 'utf-8')
      assert.match(exported, /hello export/)
      assert.deepEqual((await readdir(cwd)).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects explicit export paths outside the workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-export-'))
    const outside = await mkdtemp(join(tmpdir(), 'chovy-repl-outside-'))
    const target = join(outside, 'session.md')
    const repl = makeReplCommandInstance({
      cwd: root,
      engine: makeRuntimeEngine({
        model: 'test-model',
        messages: [{ type: 'user', role: 'user', content: [{ type: 'text', text: 'do not export outside' }] }],
      }),
    })

    try {
      await assert.rejects(
        () => withMutedConsole(() => repl.cmdExport(target)),
        /Export path must stay within the workspace/,
      )
      await assert.rejects(() => access(target))
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })
})

describe('REPL init path diagnostics', () => {
  it('creates AGENTS.md atomically when the file is missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-init-'))
    const repl = makeReplCommandInstance({ engine: { cwd: root } })

    try {
      await withMutedConsole(() => repl.cmdInit())

      const content = await readFile(join(root, 'AGENTS.md'), 'utf-8')
      assert.match(content, /# AGENTS\.md/)
      assert.deepEqual((await readdir(root)).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('fails instead of overwriting when AGENTS.md path is not a file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-repl-init-dir-'))
    await mkdir(join(root, 'AGENTS.md'))
    const repl = makeReplCommandInstance({ engine: { cwd: root } })

    try {
      await assert.rejects(
        () => withMutedConsole(() => repl.cmdInit()),
        /Failed to inspect AGENTS\.md path.*not a file/,
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function makeReplCommandInstance(overrides = {}) {
  const repl = Object.create(REPL.prototype)
  Object.assign(repl, {
    engine: { messages: [] },
    selectList: async () => [],
    confirm: async () => false,
    ...overrides,
  })
  return repl
}

function sampleToolTurnMessages() {
  return [
    { type: 'user', role: 'user', content: [{ type: 'text', text: 'inspect package file' }] },
    { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'FileRead', input: {} }] },
    { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'package data' }] },
    { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'package inspected' }] },
    { type: 'user', role: 'user', content: [{ type: 'text', text: 'second prompt' }] },
  ]
}

function makeRuntimeEngine(overrides = {}) {
  return {
    messages: [],
    compactSummary: null,
    model: 'test-model',
    sessionId: 'session-1',
    clear() {
      this.messages = []
      this.compactSummary = null
    },
    getMessages() {
      return [...this.messages]
    },
    ...overrides,
  }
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

async function withMutedConsole(fn) {
  const original = console.log
  console.log = () => {}
  try {
    return await fn()
  } finally {
    console.log = original
  }
}

async function captureConsole(fn) {
  const original = console.log
  const output = []
  console.log = (...args) => output.push(args.join(' '))
  try {
    await fn()
    return output.join('\n')
  } finally {
    console.log = original
  }
}
