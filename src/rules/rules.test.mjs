// ============================================================
// Rules 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs'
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

  it('应从项目加载 AGENTS.md', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Project Rules\n\nTest content')
    const rules = await loader.loadProjectRules()
    assert.ok(rules.includes('Project Rules'))
  })

  it('应从父目录加�?AGENTS.md', async () => {
    const subDir = join(tempDir, 'sub')
    mkdirSync(subDir, { recursive: true })
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Parent Rules')

    const subLoader = new RulesLoader({ cwd: subDir, globalDir: join(tempDir, 'global'), claudeDir: join(tempDir, '.claude') })
    const rules = await subLoader.loadProjectRules()
    assert.ok(rules.includes('Parent Rules'))
  })

  it('无规则文件时应返回空字符�', async () => {
    const rules = await loader.loadProjectRules()
    assert.strictEqual(rules, '')
  })

  it('应加载全局规则', async () => {
    const globalDir = join(tempDir, 'global')
    mkdirSync(globalDir, { recursive: true })
    writeFileSync(join(globalDir, 'AGENTS.md'), '# Global Rules')
    const rules = await loader.loadGlobalRules()
    assert.ok(rules.includes('Global Rules'))
  })

  it('应加载所有规�', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Project Rules')
    const globalDir = join(tempDir, 'global')
    mkdirSync(globalDir, { recursive: true })
    writeFileSync(join(globalDir, 'AGENTS.md'), '# Global Rules')

    const { allRules } = await loader.loadAll()
    assert.ok(allRules.includes('Project Rules'))
    assert.ok(allRules.includes('Global Rules'))
  })

  it('应创建默�?AGENTS.md', async () => {
    const filepath = await loader.createDefault(tempDir)
    assert.ok(filepath.includes('AGENTS.md'))
  })
})

describe('CustomInstructions', () => {
  let tempDir
  let instructions

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'instructions-test-'))
    instructions = new CustomInstructions({ cwd: tempDir })
  })

  it('应加载本地指令文�', async () => {
    writeFileSync(join(tempDir, 'CONTRIBUTING.md'), '# Contributing Guidelines')
    const { content, paths } = await instructions.loadAll(['CONTRIBUTING.md'])
    assert.ok(content.length > 0)
    assert.ok(content[0].includes('Contributing Guidelines'))
    assert.ok(paths.length > 0)
  })

  it('无指令时应返回空', async () => {
    const { content, paths } = await instructions.loadAll([])
    assert.strictEqual(content.length, 0)
    assert.strictEqual(paths.length, 0)
  })

  it('null 指令应返回空', async () => {
    const { content, paths } = await instructions.loadAll(null)
    assert.strictEqual(content.length, 0)
    assert.strictEqual(paths.length, 0)
  })

  it('应从配置加载指令', async () => {
    writeFileSync(join(tempDir, 'guidelines.md'), '# Guidelines')
    const { content } = await instructions.loadFromConfig({
      instructions: ['guidelines.md'],
    })
    assert.ok(content.length > 0)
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

  it('应加载规�', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Project Rules')
    const rules = await manager.load()
    assert.ok(rules.includes('Project Rules'))
  })

  it('应获取规�', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Test Rules')
    await manager.load()
    const rules = manager.getRules()
    assert.ok(rules.includes('Test Rules'))
  })

  it('应获取摘�', async () => {
    writeFileSync(join(tempDir, 'AGENTS.md'), '# Test Rules\n\nMore content')
    await manager.load()
    const summary = manager.getSummary()
    assert.strictEqual(summary.hasRules, true)
    assert.ok(summary.length > 0)
    assert.ok(summary.paths.length > 0)
  })

  it('应验证规�', () => {
    const valid = manager.validate('# Valid rules')
    assert.strictEqual(valid.valid, true)
  })

  it('空规则应有警�', () => {
    const result = manager.validate('')
    assert.strictEqual(result.valid, false)
    assert.ok(result.warnings.length > 0)
  })

  it('应创建规则文�', async () => {
    const filepath = await manager.createRulesFile()
    assert.ok(filepath.includes('AGENTS.md'))
  })
})
