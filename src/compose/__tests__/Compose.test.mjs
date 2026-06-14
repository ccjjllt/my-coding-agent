import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ComposeRun, createAgentImplementer } from '../Compose.mjs'

function mockLlm(specOverride) {
  let called = 0
  const responses = [
    { title: 't', intent: 'do x', constraints: [], acceptance: ['must compile'], open_questions: [], risks: [], ...(specOverride || {}) },
    { steps: [
      { id: 's1', title: 'first', goal: 'do first', deliverables: ['file a'], tools: ['FileWrite'], dependsOn: [] },
      { id: 's2', title: 'second', goal: 'do second', deliverables: ['file b'], tools: ['FileEdit'], dependsOn: ['s1'] },
    ] },
    { ok: true, passed: ['must compile'], failed: [], notes: 'all good' },
  ]
  return {
    generateJson: async () => responses[called++] || null,
  }
}

function llmWithPlan(plan) {
  let called = 0
  const responses = [
    { title: 't', intent: 'do x', constraints: [], acceptance: ['must compile'], open_questions: [], risks: [] },
    plan,
    { ok: true, passed: ['must compile'], failed: [], notes: 'all good' },
  ]
  return { generateJson: async () => responses[called++] || null }
}

describe('Compose', () => {
  let dir
  before(() => { dir = mkdtempSync(join(tmpdir(), 'compose-')) })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('runs SPEC -> PLAN -> implement -> VERIFY pipeline and persists artifacts', async () => {
    const calls = []
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'compose'),
      llm: mockLlm(),
      implementStep: async ({ step }) => {
        calls.push(step.id)
        return 'did ' + step.id
      },
    })
    const r = await run.run('build a thing')
    assert.equal(r.spec.acceptance.length, 1)
    assert.equal(r.plan.steps.length, 2)
    assert.deepEqual(calls, ['s1', 's2'], 'steps run in topo order')
    assert.ok(r.verdict.ok)
    assert.ok(existsSync(join(r.dir, 'spec.md')))
    assert.ok(existsSync(join(r.dir, 'plan.md')))
    assert.ok(existsSync(join(r.dir, 'verify.md')))
    assert.ok(existsSync(join(r.dir, 'transcript.md')))
    const transcript = readFileSync(join(r.dir, 'transcript.md'), 'utf-8')
    assert.ok(transcript.includes('did s1'))
    assert.ok(transcript.includes('did s2'))
    assert.deepEqual(readdirSync(r.dir).filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
  })

  it('handles unmet dependencies gracefully', async () => {
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'compose2'),
      llm: {
        generateJson: async () => null,
      },
    })
    let err
    try { await run.run('x') } catch (e) { err = e }
    assert.ok(err, 'should throw when SPEC JSON is missing')
  })

  it('rejects duplicate plan step ids before implementation starts', async () => {
    const calls = []
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'compose-duplicate-ids'),
      llm: llmWithPlan({ steps: [
        { id: 's1', title: 'first', goal: 'do first', deliverables: [], tools: [], dependsOn: [] },
        { id: 's1', title: 'again', goal: 'do again', deliverables: [], tools: [], dependsOn: [] },
      ] }),
      implementStep: async ({ step }) => { calls.push(step.id); return 'done' },
    })

    await assert.rejects(() => run.run('build a thing'), /duplicate plan step id s1/)
    assert.deepEqual(calls, [])
  })

  it('rejects unknown plan dependencies before implementation starts', async () => {
    const calls = []
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'compose-unknown-dep'),
      llm: llmWithPlan({ steps: [
        { id: 's1', title: 'first', goal: 'do first', deliverables: [], tools: [], dependsOn: ['missing'] },
      ] }),
      implementStep: async ({ step }) => { calls.push(step.id); return 'done' },
    })

    await assert.rejects(() => run.run('build a thing'), /depends on unknown step missing/)
    assert.deepEqual(calls, [])
  })

  it('rejects dependency cycles as structural compose failures', async () => {
    const calls = []
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'compose-cycle'),
      llm: llmWithPlan({ steps: [
        { id: 's1', title: 'first', goal: 'do first', deliverables: [], tools: [], dependsOn: ['s2'] },
        { id: 's2', title: 'second', goal: 'do second', deliverables: [], tools: [], dependsOn: ['s1'] },
      ] }),
      implementStep: async ({ step }) => { calls.push(step.id); return 'done' },
    })

    await assert.rejects(() => run.run('build a thing'), /dependency cycle detected: s1 -> s2 -> s1/)
    assert.deepEqual(calls, [])
  })

  it('rejects oversized compose plans', async () => {
    const steps = Array.from({ length: 8 }, (_, i) => ({
      id: `s${i + 1}`,
      title: `step ${i + 1}`,
      goal: 'do work',
      deliverables: [],
      tools: [],
      dependsOn: [],
    }))
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'compose-too-many'),
      llm: llmWithPlan({ steps }),
      implementStep: async () => 'done',
    })

    await assert.rejects(() => run.run('build a thing'), /plan has too many steps \(8\); maximum is 7/)
  })

  it('stops implementation when the compose signal is aborted', async () => {
    const controller = new AbortController()
    const calls = []
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'compose-abort'),
      llm: mockLlm(),
      signal: controller.signal,
      implementStep: async ({ step, signal }) => {
        assert.strictEqual(signal, controller.signal)
        calls.push(step.id)
        if (step.id === 's1') controller.abort(new Error('user_abort'))
        return 'did ' + step.id
      },
    })

    await assert.rejects(() => run.run('build a thing'), /Compose aborted: user_abort/)
    assert.deepEqual(calls, ['s1'])
  })

  it('keeps missing compose artifacts compatible with null', async () => {
    const content = await ComposeRun.loadArtifact(join(dir, 'compose-missing'), 'run-1', 'spec.md')

    assert.equal(content, null)
  })

  it('fails explicitly when an existing compose artifact cannot be read as a file', async () => {
    const baseDir = join(dir, 'compose-load-failure')
    const artifactPath = join(baseDir, 'run-1', 'spec.md')
    mkdirSync(artifactPath, { recursive: true })

    await assert.rejects(
      () => ComposeRun.loadArtifact(baseDir, 'run-1', 'spec.md'),
      err => {
        assert.match(err.message, /Failed to read compose artifact/)
        assert.match(err.message, /spec\.md/)
        assert.equal(err.path, artifactPath)
        assert.ok(err.cause)
        return true
      },
    )
  })
})

describe('createAgentImplementer', () => {
  let dir
  before(() => { dir = mkdtempSync(join(tmpdir(), 'compose-impl-')) })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('builds a self-contained prompt and returns the agent output', async () => {
    let captured = null
    const implementer = createAgentImplementer({
      cwd: dir,
      runAgentImpl: (params) => {
        captured = params
        return (async function* () {
          yield { type: 'text_delta', data: { text: 'created file X' } }
          yield { type: 'agent_complete', data: { output: 'done', toolCalls: 2 } }
        })()
      },
    })
    const out = await implementer({
      step: { id: 's1', title: 'first', goal: 'do first', deliverables: ['file a', 'file b'] },
      spec: { title: 'demo', intent: 'build demo' },
      cwd: dir,
    })
    assert.equal(out, 'created file X')
    // prompt 必须携带 spec 意图、step 目标、deliverables
    assert.match(captured.prompt, /demo/)
    assert.match(captured.prompt, /do first/)
    assert.match(captured.prompt, /file a/)
    assert.match(captured.prompt, /file b/)
    assert.equal(captured.agentDef.agentType, 'general-purpose')
  })

  it('surfaces agent errors as STEP ERROR', async () => {
    const implementer = createAgentImplementer({
      cwd: dir,
      runAgentImpl: () => (async function* () {
        yield { type: 'agent_error', data: { error: 'provider down' } }
      })(),
    })
    const out = await implementer({
      step: { id: 's1', title: 't', goal: 'g', deliverables: [] },
      spec: { title: 't', intent: 'i' },
      cwd: dir,
    })
    assert.match(out, /STEP ERROR/)
    assert.match(out, /provider down/)
  })

  it('surfaces agent aborts as STEP ERROR', async () => {
    const implementer = createAgentImplementer({
      cwd: dir,
      runAgentImpl: () => (async function* () {
        yield { type: 'aborted', data: { reason: 'user cancel' } }
      })(),
    })
    const out = await implementer({
      step: { id: 's1', title: 't', goal: 'g', deliverables: [] },
      spec: { title: 't', intent: 'i' },
      cwd: dir,
    })
    assert.match(out, /STEP ERROR/)
    assert.match(out, /aborted|cancel/)
  })

  it('returns a STEP ERROR when the runner throws', async () => {
    const implementer = createAgentImplementer({
      cwd: dir,
      runAgentImpl: () => { throw new Error('spawn failed') },
    })
    const out = await implementer({
      step: { id: 's1', title: 't', goal: 'g', deliverables: [] },
      spec: { title: 't', intent: 'i' },
      cwd: dir,
    })
    assert.match(out, /STEP ERROR/)
    assert.match(out, /spawn failed/)
  })

  it('end-to-end: ComposeRun + createAgentImplementer run the full pipeline with real step execution', async () => {
    const executedSteps = []
    const implementer = createAgentImplementer({
      cwd: dir,
      runAgentImpl: (params) => {
        // 从 prompt 里推断 step id 以模拟真实执行
        const m = params.prompt.match(/Your step: (\S+)/)
        const id = m ? m[1].split('—')[0].trim() : 'unknown'
        executedSteps.push(id)
        return (async function* () {
          yield { type: 'text_delta', data: { text: `implemented ${id}` } }
          yield { type: 'agent_complete', data: { output: 'done' } }
        })()
      },
    })
    const run = new ComposeRun({
      cwd: dir,
      baseDir: join(dir, 'e2e'),
      llm: mockLlm(),
      implementStep: implementer,
    })
    const r = await run.run('build something')
    assert.equal(r.plan.steps.length, 2)
    assert.ok(executedSteps.length >= 2, 'both steps must be executed by the implementer')
    const transcript = readFileSync(join(r.dir, 'transcript.md'), 'utf-8')
    assert.match(transcript, /implemented s1/)
    assert.match(transcript, /implemented s2/)
  })
})
