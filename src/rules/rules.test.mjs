import { beforeEach, describe, it, mock } from 'node:test'
import assert from 'node:assert'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { RulesLoader } from './RulesLoader.mjs'
import { CustomInstructions } from './CustomInstructions.mjs'
import { RulesManager } from './RulesManager.mjs'

describe('RulesLoader', () => {
  let tempDir
  let loader

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'rules-test-'))
    loader = new RulesLoader({ cwd: tempDir, globalDir: join(tempDir, 'global'), claudeDir: join(tempDir, '.claude') })
  })

  it('loads AGENTS.md from the project directory', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Project Rules\n\nTest content')
    const rules = await loader.loadProjectRules()
    assert.ok(rules.includes('Project Rules'))
  })

  it('loads AGENTS.md from a parent directory', async () => {
    const subDir = join(tempDir, 'sub')
    mkdirSync(subDir, { recursive: true })
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Parent Rules')

    const subLoader = new RulesLoader({ cwd: subDir, globalDir: join(tempDir, 'global'), claudeDir: join(tempDir, '.claude') })
    const rules = await subLoader.loadProjectRules()
    assert.ok(rules.includes('Parent Rules'))
  })

  it('returns empty project rules when no optional rules file exists', async () => {
    const rules = await loader.loadProjectRules()
    assert.strictEqual(rules, '')
  })

  it('loads global rules', async () => {
    const globalDir = join(tempDir, 'global')
    mkdirSync(globalDir, { recursive: true })
    writeFileSync(join(globalDir, 'AGENTS.md'), '# Global Rules')
    const rules = await loader.loadGlobalRules()
    assert.ok(rules.includes('Global Rules'))
  })

  it('loads all rule sources', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Project Rules')
    const globalDir = join(tempDir, 'global')
    mkdirSync(globalDir, { recursive: true })
    writeFileSync(join(globalDir, 'AGENTS.md'), '# Global Rules')

    const { allRules } = await loader.loadAll()
    assert.ok(allRules.includes('Project Rules'))
    assert.ok(allRules.includes('Global Rules'))
  })

  it('creates default AGENTS.md atomically', async () => {
    const filepath = await loader.createDefault(tempDir)
    assert.ok(filepath.includes('AGENTS.md'))
  })

  it('fails loudly when an existing rules path cannot be read', async (t) => {
    if (process.platform === 'win32') {
      t.skip('Windows ACL behavior is not stable enough for chmod-based unreadable-file checks')
      return
    }

    const rulesPath = join(tempDir, 'AGENTS.md')
    writeFileSync(rulesPath, '# Secret Rules')
    chmodSync(rulesPath, 0o000)
    t.after(() => chmodSync(rulesPath, 0o600))

    await assert.rejects(
      () => loader.loadProjectRules(),
      /Failed to read rules file/
    )
  })

  it('fails loudly when a rules path cannot be inspected', async () => {
    const blocker = join(tempDir, 'global')
    writeFileSync(blocker, 'not a directory')
    const blockedLoader = new RulesLoader({ cwd: tempDir, globalDir: blocker, legacyGlobalDir: join(tempDir, 'legacy'), claudeDir: join(tempDir, '.claude') })

    await assert.rejects(
      () => blockedLoader.loadGlobalRules(),
      /Rules directory is not a directory/
    )
  })
})

describe('CustomInstructions', () => {
  let tempDir
  let instructions

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'instructions-test-'))
    instructions = new CustomInstructions({ cwd: tempDir })
  })

  it('loads local instruction files', async () => {
    writeFileSync(join(tempDir, 'CONTRIBUTING.md'), '# Contributing Guidelines')
    const { content, paths } = await instructions.loadAll(['CONTRIBUTING.md'])
    assert.ok(content.length > 0)
    assert.ok(content[0].includes('Contributing Guidelines'))
    assert.ok(paths.length > 0)
  })

  it('returns empty content when no instructions are configured', async () => {
    const { content, paths } = await instructions.loadAll([])
    assert.strictEqual(content.length, 0)
    assert.strictEqual(paths.length, 0)
  })

  it('returns empty content for null instructions', async () => {
    const { content, paths } = await instructions.loadAll(null)
    assert.strictEqual(content.length, 0)
    assert.strictEqual(paths.length, 0)
  })

  it('loads instructions from config', async () => {
    writeFileSync(join(tempDir, 'guidelines.md'), '# Guidelines')
    const { content } = await instructions.loadFromConfig({
      instructions: ['guidelines.md'],
    })
    assert.ok(content.length > 0)
  })

  it('loads deterministic first match for glob instructions', async () => {
    writeFileSync(join(tempDir, 'b.md'), '# B')
    writeFileSync(join(tempDir, 'a.md'), '# A')

    const { content, paths } = await instructions.loadAll(['*.md'])

    assert.strictEqual(paths.length, 1)
    assert.match(paths[0], /a\.md$/)
    assert.ok(content[0].includes('# A'))
  })

  it('returns empty content when a local instruction is missing', async () => {
    const { content, paths } = await instructions.loadAll(['missing.md'])
    assert.deepStrictEqual(content, [])
    assert.deepStrictEqual(paths, [])
  })

  it('fails loudly when a configured instruction path is a directory', async () => {
    mkdirSync(join(tempDir, 'docs'))

    await assert.rejects(
      () => instructions.loadAll(['docs']),
      /Custom instruction path is not a file/
    )
  })

  it('rejects invalid instruction entries', async () => {
    await assert.rejects(
      () => instructions.loadAll([null]),
      /Invalid custom instruction entry/
    )
  })

  it('fails loudly when a remote instruction returns an error status', async () => {
    const originalFetch = globalThis.fetch
    mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 503 }))
    try {
      await assert.rejects(
        () => instructions.loadAll(['https://example.test/rules.md']),
        /HTTP 503/
      )
    } finally {
      globalThis.fetch = originalFetch
      mock.restoreAll()
    }
  })
})

describe('RulesManager', () => {
  let tempDir
  let manager

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'rules-manager-test-'))
    manager = new RulesManager({
      cwd: tempDir,
      globalDir: join(tempDir, 'global'),
      claudeDir: join(tempDir, '.claude'),
    })
  })

  it('loads rules', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Project Rules')
    const rules = await manager.load()
    assert.ok(rules.includes('Project Rules'))
  })

  it('returns loaded rules', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Test Rules')
    await manager.load()
    const rules = manager.getRules()
    assert.ok(rules.includes('Test Rules'))
  })

  it('returns a rule summary', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Test Rules\n\nMore content')
    await manager.load()
    const summary = manager.getSummary()
    assert.strictEqual(summary.hasRules, true)
    assert.ok(summary.length > 0)
    assert.ok(summary.paths.length > 0)
  })

  it('validates rules', () => {
    const valid = manager.validate('# Valid rules')
    assert.strictEqual(valid.valid, true)
  })

  it('warns on empty rules', () => {
    const result = manager.validate('')
    assert.strictEqual(result.valid, false)
    assert.ok(result.warnings.length > 0)
  })

  it('creates rules files', async () => {
    const filepath = await manager.createRulesFile()
    assert.ok(filepath.includes('AGENTS.md'))
  })
})
