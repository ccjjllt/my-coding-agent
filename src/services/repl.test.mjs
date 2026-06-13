import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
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

async function withMutedConsole(fn) {
  const original = console.log
  console.log = () => {}
  try {
    return await fn()
  } finally {
    console.log = original
  }
}
