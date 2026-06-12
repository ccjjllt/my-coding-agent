import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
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
  })

  it('exposes status', async () => {
    const mgr = new DreamManager()
    assert.equal(typeof mgr.run, 'function')
    assert.equal(mgr.getStatus().running, false)
  })
})
