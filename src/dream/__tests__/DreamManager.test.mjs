import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { DreamManager } from '../DreamManager.mjs'
import { projectHash } from '../../memory/projectHash.mjs'

describe('DreamManager (real)', () => {
  let dir
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'dream-'))
    mkdirSync(join(dir, 'note-source'), { recursive: true })
    writeFileSync(join(dir, 'note-source', 'rule.md'), '---\ndescription: agents must run rg\ntype: rule\n---\nbody')
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('reports nothing-to-consolidate when memory tree is empty', async () => {
    const mgr = new DreamManager({ baseDir: join(dir, 'memory-empty') })
    const out = await mgr.run(dir)
    assert.equal(out.success, true)
    assert.match(out.summary, /Nothing|empty/i)
  })

  it('runs LLM consolidation and writes MEMORY.md', async () => {
    const baseDir = join(dir, 'memory-real')
    mkdirSync(baseDir, { recursive: true })
    writeFileSync(join(baseDir, 'session-rule.md'), '---\ndescription: prefer pnpm\ntype: rule\n---\nbody')

    const mgr = new DreamManager({
      baseDir,
      llm: {
        generateJson: async () => ({
          rules: ['prefer pnpm over npm'],
          architecture: ['QueryEngine drives the loop'],
          knowledge: ['memory tree lives in .claude/memory'],
          patterns: [],
          gotchas: [],
          summary: 'consolidated 3 facts',
        }),
      },
    })
    const out = await mgr.run(dir)
    assert.equal(out.success, true)
    assert.equal(out.added, 3)
    const memPath = join(baseDir, 'projects', projectHash(dir), 'MEMORY.md')
    assert.ok(existsSync(memPath))
    const text = readFileSync(memPath, 'utf-8')
    assert.match(text, /## Rules/)
    assert.match(text, /prefer pnpm over npm/)
    assert.match(text, /## Architecture/)
    assert.deepEqual(readdirSync(join(baseDir, 'projects', projectHash(dir))).sort(), ['MEMORY.md'])
  })

  it('fails instead of rewriting memory when signals exist but no LLM is configured', async () => {
    const baseDir = join(dir, 'memory-no-llm')
    const mgr = new DreamManager({
      baseDir,
      llm: false,
      collectSignals: async () => ({
        headers: [{ path: 'rule.md', age: 'new', description: 'prefer rg', type: 'rule' }],
        session: [],
      }),
    })

    const out = await mgr.run(dir)

    assert.equal(out.success, false)
    assert.match(out.error, /configured LLM/)
    assert.equal(out.added, 0)
  })

  it('fails when the LLM does not return valid consolidation JSON', async () => {
    const mgr = new DreamManager({
      baseDir: join(dir, 'memory-invalid-json'),
      llm: { generateJson: async () => null },
      collectSignals: async () => ({
        headers: [],
        session: [{ id: 's1', title: 'Session', text: 'user: remember this' }],
      }),
    })

    const out = await mgr.run(dir)

    assert.equal(out.success, false)
    assert.match(out.error, /valid consolidation JSON/)
  })

  it('reports conversation signal collection failures instead of treating them as empty input', async () => {
    const failure = new Error('conversation database is unreadable')
    failure.code = 'EACCES'
    failure.path = join(dir, 'blocked-conversations')
    const mgr = new DreamManager({
      baseDir: join(dir, 'memory-signal-failure'),
      conversationStore: {
        load: async () => { throw failure },
        list: () => [],
      },
    })

    const out = await mgr.run(dir)

    assert.equal(out.success, false)
    assert.match(out.error, /Failed to collect dream conversation signals/)
    assert.match(out.error, /conversation database is unreadable/)
    assert.equal(mgr.getStatus().running, false)
  })

  it('fails instead of treating unreadable existing MEMORY.md as empty memory', async () => {
    const baseDir = join(dir, 'memory-existing-read-failure')
    const memoryPath = join(baseDir, 'projects', projectHash(dir), 'MEMORY.md')
    mkdirSync(memoryPath, { recursive: true })
    const mgr = new DreamManager({ baseDir })

    const out = await mgr.run(dir)

    assert.equal(out.success, false)
    assert.match(out.error, /Failed to read existing dream memory/)
    assert.match(out.error, /MEMORY\.md/)
    assert.equal(mgr.getStatus().running, false)
  })

  it('uses a workspace lock to reject concurrent dream runs across manager instances', async () => {
    const baseDir = join(dir, 'memory-concurrent-lock')
    let releaseFirstRun
    const firstCanFinish = new Promise(resolve => {
      releaseFirstRun = resolve
    })
    let collectEntered
    const collectEnteredPromise = new Promise(resolve => {
      collectEntered = resolve
    })
    const first = new DreamManager({
      baseDir,
      llm: { generateJson: async () => ({ rules: ['lock protected'], summary: 'locked' }) },
      collectSignals: async () => {
        collectEntered()
        await firstCanFinish
        return { headers: [{ path: 'rule.md', age: 'new', description: 'lock', type: 'rule' }], session: [] }
      },
    })
    const second = new DreamManager({
      baseDir,
      llm: { generateJson: async () => ({ rules: ['should not run'], summary: 'second' }) },
      collectSignals: async () => ({ headers: [{ path: 'rule.md', age: 'new', description: 'second', type: 'rule' }], session: [] }),
    })

    const firstRun = first.run(dir)
    await collectEnteredPromise
    const secondOut = await second.run(dir)
    releaseFirstRun()
    const firstOut = await firstRun

    assert.equal(secondOut.success, false)
    assert.equal(secondOut.error, 'dream already running')
    assert.match(secondOut.lockPath, /dream\.lock$/)
    assert.equal(second.getStatus().running, false)
    assert.equal(firstOut.success, true)
  })

  it('exposes status', async () => {
    const mgr = new DreamManager()
    assert.equal(typeof mgr.run, 'function')
    assert.equal(mgr.getStatus().running, false)
  })
})
