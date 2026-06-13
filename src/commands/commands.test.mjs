// ============================================================
// Commands 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  fromJSON,
  fromMarkdown,
  parseFrontmatter,
  extractHints,
  validateCommand,
} from './CommandDefinition.mjs'
import { CommandLoader } from './CommandLoader.mjs'
import { CommandTemplate, processTemplate } from './CommandTemplate.mjs'

describe('CommandDefinition', () => {
  it('应从 JSON 创建命令', () => {
    const cmd = fromJSON('test', {
      template: 'Run tests',
      description: 'Run test suite',
      agent: 'build',
    })
    assert.strictEqual(cmd.name, 'test')
    assert.strictEqual(cmd.template, 'Run tests')
    assert.strictEqual(cmd.description, 'Run test suite')
    assert.strictEqual(cmd.agent, 'build')
    assert.strictEqual(cmd.source, 'command')
  })

  it('rejects unsafe command names', () => {
    assert.throws(
      () => fromJSON('../escape', { template: 'Run' }),
      /Command name contains invalid characters/
    )
  })

  it('缺少 template 应抛出错', () => {
    assert.throws(() => fromJSON('test', { description: 'No template' }), /requires a template/)
  })

  it('应从 Markdown 创建命令', () => {
    const cmd = fromMarkdown('review', `---
description: Review code
agent: build
---

Review the code in $ARGUMENTS`)
    assert.strictEqual(cmd.name, 'review')
    assert.strictEqual(cmd.description, 'Review code')
    assert.strictEqual(cmd.agent, 'build')
    assert.ok(cmd.template.includes('$ARGUMENTS'))
  })

  it('应解?frontmatter', () => {
    const { frontmatter, body } = parseFrontmatter(`---
description: Test command
agent: build
model: gpt-4
---

This is the template`)
    assert.strictEqual(frontmatter.description, 'Test command')
    assert.strictEqual(frontmatter.agent, 'build')
    assert.strictEqual(frontmatter.model, 'gpt-4')
    assert.ok(body.includes('This is the template'))
  })

  it('?frontmatter 应返回原始内', () => {
    const { frontmatter, body } = parseFrontmatter('Just a template')
    assert.deepStrictEqual(frontmatter, {})
    assert.strictEqual(body, 'Just a template')
  })

  it('应提取参数提', () => {
    const hints1 = extractHints('Create $ARGUMENTS component')
    assert.ok(hints1.includes('$ARGUMENTS'))

    const hints2 = extractHints('Create $1 in $2')
    assert.ok(hints2.includes('$1'))
    assert.ok(hints2.includes('$2'))
  })

  it('应验证命令定', () => {
    const valid = validateCommand({ name: 'test', template: 'Run tests' })
    assert.strictEqual(valid.valid, true)

    const invalid = validateCommand({ name: '', template: '' })
    assert.strictEqual(invalid.valid, false)
    assert.ok(invalid.errors.length > 0)
  })

  it('reports unsafe command names during validation', () => {
    const result = validateCommand({ name: 'bad/name', template: 'Run' })
    assert.strictEqual(result.valid, false)
    assert.ok(result.errors.some(error => error.includes('Command name contains invalid characters')))
  })
})

describe('CommandLoader', () => {
  let tempDir
  let loader

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'cmd-test-'))
    loader = new CommandLoader({
      cwd: tempDir,
      globalDir: join(tempDir, 'global'),
      legacyGlobalDir: join(tempDir, 'legacy-global'),
    })
  })

  it('应加载内置命', async () => {
    await loader.load()
    assert.ok(loader.get('init'))
    assert.ok(loader.get('review'))
    assert.ok(loader.get('help'))
  })

  it('应从配置加载命令', async () => {
    await loader.load({
      command: {
        test: {
          template: 'Run tests',
          description: 'Test command',
        },
      },
    })
    assert.ok(loader.get('test'))
    assert.strictEqual(loader.get('test').template, 'Run tests')
  })

  it('应从 Markdown 文件加载命令', async () => {
    const cmdDir = join(tempDir, '.cc', 'commands')
    const { mkdirSync } = await import('fs')
    mkdirSync(cmdDir, { recursive: true })

    writeFileSync(join(cmdDir, 'deploy.md'), `---
description: Deploy application
---

Deploy the app to $ARGUMENTS`)

    await loader.load()
    assert.ok(loader.get('deploy'))
    assert.strictEqual(loader.get('deploy').description, 'Deploy application')
  })

  it('应列出所有命', async () => {
    await loader.load({ command: { test: { template: 'test' } } })
    const list = loader.list()
    assert.ok(list.length >= 4) // 3 builtin + 1 custom
  })

  it('应搜索命', async () => {
    await loader.load({ command: { deploy: { template: 'deploy', description: 'Deploy app' } } })
    const results = loader.search('deploy')
    assert.ok(results.length > 0)
  })

  it('应注册自定义命令', async () => {
    await loader.load()
    loader.register('custom', { template: 'Custom command', description: 'Custom' })
    assert.ok(loader.get('custom'))
  })

  it('rejects unsafe runtime command registrations', async () => {
    await loader.load()
    assert.throws(
      () => loader.register('bad/name', { template: 'Bad' }),
      /Command name contains invalid characters/
    )
  })

  it('应删除命', async () => {
    await loader.load()
    loader.register('temp', { template: 'Temp' })
    loader.unregister('temp')
    assert.ok(!loader.get('temp'))
  })
  it('keeps missing command directories compatible', async () => {
    const commands = await loader.load()
    assert.ok(commands.has('init'))
    assert.ok(commands.has('review'))
  })

  it('fails explicitly when an existing command directory path is not a directory', async () => {
    writeFileSync(join(tempDir, 'commands'), 'not a directory')

    await assert.rejects(
      () => loader.load(),
      /Failed to inspect command directory .*commands.*not a directory/
    )
  })

  it('fails explicitly when an existing command markdown file is malformed', async () => {
    const cmdDir = join(tempDir, '.mimocode', 'commands')
    const { mkdirSync } = await import('fs')
    mkdirSync(cmdDir, { recursive: true })
    writeFileSync(join(cmdDir, 'broken.md'), '')

    await assert.rejects(
      () => loader.load(),
      /Failed to load command "broken" from .*broken\.md.*empty template/
    )
  })

  it('fails explicitly when command config is malformed', async () => {
    await assert.rejects(
      () => loader.load({ command: { broken: { description: 'missing template' } } }),
      /Failed to load command "broken" from config.*requires a template/
    )
  })
})

describe('CommandTemplate', () => {
  let template

  beforeEach(() => {
    template = new CommandTemplate({ cwd: process.cwd(), silent: true })
  })

  it('应替?$ARGUMENTS', async () => {
    const result = await template.process('Create $ARGUMENTS', 'Button')
    assert.strictEqual(result, 'Create Button')
  })

  it('应替换位置参', async () => {
    const result = await template.process('Create $1 in $2', 'Button src')
    assert.strictEqual(result, 'Create Button in src')
  })

  it('应支持引号参', async () => {
    const result = await template.process('$1', '"hello world"')
    assert.strictEqual(result, 'hello world')
  })

  it('未提供的参数应替换为', async () => {
    const result = await template.process('$1 and $2', 'only-first')
    assert.strictEqual(result, 'only-first and ')
  })

  it('应注?Shell 输出', async () => {
    const result = await template.process('Current dir: !`pwd`')
    assert.ok(result.includes('Current dir:'))
    assert.ok(!result.includes('!`pwd`'))
  })

  it('Shell 命令失败应优雅处', async () => {
    const result = await template.process('Result: !`nonexistent-command-xyz`')
    assert.ok(result.includes('[Command blocked:'))
  })

  it('应注入文件引', async () => {
    const testFile = join(process.cwd(), 'test-inject.txt')
    writeFileSync(testFile, 'File content here')

    try {
      const result = await template.process('Check @test-inject.txt')
      assert.ok(result.includes('File content here'))
      assert.ok(result.includes('```'))
    } finally {
      rmSync(testFile, { force: true })
    }
  })

  it('不存在的文件应保留原始引', async () => {
    const result = await template.process('Check @nonexistent.txt')
    assert.ok(result.includes('@nonexistent.txt'))
  })

  it('应处理多个占位符', async () => {
    const result = await template.process('$1 and $ARGUMENTS and $2', 'first extra second')
    assert.strictEqual(result, 'first and first extra second and extra')
  })

  it('应处理空模板', async () => {
    const result = await template.process('', 'args')
    assert.strictEqual(result, '')
  })
})
