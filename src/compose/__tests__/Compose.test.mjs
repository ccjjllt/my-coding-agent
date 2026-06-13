import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ComposeRun } from '../Compose.mjs'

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
})
