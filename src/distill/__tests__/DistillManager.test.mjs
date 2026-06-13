import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync, readdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { DistillManager } from '../DistillManager.mjs'

describe('DistillManager (real)', () => {
  let dir
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'distill-'))
    mkdirSync(dir, { recursive: true })
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('packages shortlisted skills into SKILL.md', async () => {
    const skillsDir = join(dir, '.claude', 'skills')
    const mgr = new DistillManager({
      skillsDir,
      llm: {
        generateJson: async () => ({
          shortlist: [
            {
              name: 'run-rg',
              title: 'Search with ripgrep',
              description: 'Use ripgrep for content searches.',
              evidence: 'user repeatedly invoked rg across sessions',
              steps: ['Open the project', 'Run rg --files', 'Pipe to xargs'],
              form: 'skill',
              reason: 'recurrent ergonomic workflow',
            },
            { name: 'unrelated', form: 'skip', description: 'too narrow', evidence: '...' },
          ],
          summary: 'distilled 1 skill, skipped 1',
        }),
      },
    })
    const out = await mgr.run(dir)
    assert.equal(out.success, true)
    assert.equal(out.added, 1)
    assert.equal(out.skipped, 1)
    const skillPath = join(skillsDir, 'run-rg', 'SKILL.md')
    assert.ok(existsSync(skillPath))
    const text = readFileSync(skillPath, 'utf-8')
    assert.match(text, /name: run-rg/)
    assert.match(text, /Search with ripgrep/)
    assert.match(text, /Run rg --files/)
    assert.deepEqual(readdirSync(join(skillsDir, 'run-rg')).sort(), ['SKILL.md'])
  })

  it('returns success with summary when no LLM is configured', async () => {
    const mgr = new DistillManager({ skillsDir: join(dir, 'no-llm'), llm: false, collectSignals: async () => [] })
    const out = await mgr.run(dir)
    assert.equal(out.success, true)
  })

  it('fails instead of pretending to distill when sessions exist but no LLM is configured', async () => {
    const mgr = new DistillManager({
      skillsDir: join(dir, 'sessions-no-llm'),
      llm: false,
      collectSignals: async () => [{ id: 's1', title: 'Session', text: 'user: repeat this workflow' }],
    })

    const out = await mgr.run(dir)

    assert.equal(out.success, false)
    assert.match(out.error, /configured LLM/)
    assert.equal(out.added, 0)
  })

  it('fails when the LLM does not return valid shortlist JSON', async () => {
    const mgr = new DistillManager({
      skillsDir: join(dir, 'invalid-json'),
      llm: { generateJson: async () => null },
      collectSignals: async () => [{ id: 's1', title: 'Session', text: 'user: repeat this workflow' }],
    })

    const out = await mgr.run(dir)

    assert.equal(out.success, false)
    assert.match(out.error, /valid shortlist JSON/)
  })

  it('reports conversation signal collection failures instead of treating them as empty input', async () => {
    const failure = new Error('conversation store cannot be read')
    failure.code = 'EIO'
    failure.path = join(dir, 'blocked-conversations')
    const mgr = new DistillManager({
      skillsDir: join(dir, 'signal-failure'),
      conversationStore: {
        load: async () => { throw failure },
        list: () => [],
      },
    })

    const out = await mgr.run(dir)

    assert.equal(out.success, false)
    assert.match(out.error, /Failed to collect distill conversation signals/)
    assert.match(out.error, /conversation store cannot be read/)
    assert.equal(mgr.getStatus().running, false)
  })

  it('uses a workspace lock to reject concurrent distill runs across manager instances', async () => {
    const skillsDir = join(dir, 'skills-concurrent-lock')
    let releaseFirstRun
    const firstCanFinish = new Promise(resolve => {
      releaseFirstRun = resolve
    })
    let collectEntered
    const collectEnteredPromise = new Promise(resolve => {
      collectEntered = resolve
    })
    const first = new DistillManager({
      skillsDir,
      llm: {
        generateJson: async () => ({
          shortlist: [{ name: 'locked-skill', title: 'Locked Skill', description: 'locked', steps: ['one'], form: 'skill' }],
          summary: 'locked',
        }),
      },
      collectSignals: async () => {
        collectEntered()
        await firstCanFinish
        return [{ id: 's1', title: 'Session', text: 'user: repeat workflow' }]
      },
    })
    const second = new DistillManager({
      skillsDir,
      llm: {
        generateJson: async () => ({
          shortlist: [{ name: 'second-skill', title: 'Second Skill', description: 'second', steps: ['two'], form: 'skill' }],
          summary: 'second',
        }),
      },
      collectSignals: async () => [{ id: 's2', title: 'Session', text: 'user: repeat workflow again' }],
    })

    const firstRun = first.run(dir)
    await collectEnteredPromise
    const secondOut = await second.run(dir)
    releaseFirstRun()
    const firstOut = await firstRun

    assert.equal(secondOut.success, false)
    assert.equal(secondOut.error, 'distill already running')
    assert.match(secondOut.lockPath, /distill\.lock$/)
    assert.equal(second.getStatus().running, false)
    assert.equal(firstOut.success, true)
    assert.equal(existsSync(join(skillsDir, 'locked-skill', 'SKILL.md')), true)
    assert.equal(existsSync(join(skillsDir, 'second-skill', 'SKILL.md')), false)
  })
})
