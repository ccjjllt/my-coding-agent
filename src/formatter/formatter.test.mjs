// ============================================================
// Formatter 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { FormatterRegistry, resetFormatterRegistry } from './FormatterRegistry.mjs'
import { getBuiltinFormatters, prettier, biome, ruff, rustfmt } from './builtin-formatters.mjs'
import { FormatterExecutor } from './FormatterExecutor.mjs'

describe('FormatterRegistry', () => {
  let registry

  beforeEach(() => {
    resetFormatterRegistry()
    registry = new FormatterRegistry()
  })

  it('应注册格式化工具', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    assert.ok(registry.has('test'))
  })

  it('注册重复工具应抛出错�?, () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    assert.throws(() => {
      registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    })
  })

  it('应批量注册工�?, () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    assert.ok(registry.has('a'))
    assert.ok(registry.has('b'))
  })

  it('应列出所有工�?, () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    assert.strictEqual(registry.list().length, 2)
  })

  it('应列出启用的工具', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'], disabled: true },
    ])
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应根据扩展名查找工具', () => {
    registry.registerAll([
      { name: 'prettier', extensions: ['.js', '.ts'], command: ['prettier'] },
      { name: 'rustfmt', extensions: ['.rs'], command: ['rustfmt'] },
    ])
    const jsFormatters = registry.findByExtension('test.js')
    assert.strictEqual(jsFormatters.length, 1)
    assert.strictEqual(jsFormatters[0].name, 'prettier')

    const rsFormatters = registry.findByExtension('test.rs')
    assert.strictEqual(rsFormatters.length, 1)
    assert.strictEqual(rsFormatters[0].name, 'rustfmt')
  })

  it('应查找第一个匹配的工具', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.js'], command: ['b'] },
    ])
    const first = registry.findFirstByExtension('test.js')
    assert.ok(first)
    assert.strictEqual(first.name, 'a')
  })

  it('无匹配时应返�?null', () => {
    registry.register({ name: 'js', extensions: ['.js'], command: ['js'] })
    const result = registry.findFirstByExtension('test.py')
    assert.strictEqual(result, null)
  })

  it('应搜索工�?, () => {
    registry.registerAll([
      { name: 'prettier', extensions: ['.js'], command: ['prettier'] },
      { name: 'biome', extensions: ['.js'], command: ['biome'] },
    ])
    const results = registry.search('prettier')
    assert.strictEqual(results.length, 1)
    assert.strictEqual(results[0].name, 'prettier')
  })

  it('应设置全局禁用', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    registry.setGlobalDisabled(true)
    assert.strictEqual(registry.listEnabled().length, 0)
    registry.setGlobalDisabled(false)
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应禁用特定工�?, () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    registry.setDisabled('test', true)
    assert.strictEqual(registry.listEnabled().length, 0)
    registry.setDisabled('test', false)
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应获取所有扩展名', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js', '.ts'], command: ['a'] },
      { name: 'b', extensions: ['.rs'], command: ['b'] },
    ])
    const extensions = registry.getAllExtensions()
    assert.ok(extensions.includes('.js'))
    assert.ok(extensions.includes('.ts'))
    assert.ok(extensions.includes('.rs'))
  })

  it('应获取状态摘�?, () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    const status = registry.getStatus()
    assert.strictEqual(status.total, 2)
    assert.strictEqual(status.enabled, 2)
    assert.strictEqual(status.globalDisabled, false)
  })
})

describe('Built-in Formatters', () => {
  it('应包含所有内置工�?, () => {
    const formatters = getBuiltinFormatters()
    assert.ok(formatters.length >= 10)
  })

  it('应包�?prettier', () => {
    assert.ok(prettier)
    assert.ok(prettier.extensions.includes('.js'))
    assert.ok(prettier.extensions.includes('.ts'))
  })

  it('应包�?biome', () => {
    assert.ok(biome)
    assert.ok(biome.extensions.includes('.js'))
  })

  it('应包�?ruff', () => {
    assert.ok(ruff)
    assert.ok(ruff.extensions.includes('.py'))
  })

  it('应包�?rustfmt', () => {
    assert.ok(rustfmt)
    assert.ok(rustfmt.extensions.includes('.rs'))
  })
})

describe('FormatterExecutor', () => {
  let registry
  let executor

  beforeEach(() => {
    resetFormatterRegistry()
    registry = new FormatterRegistry()
    registry.registerAll([
      { name: 'test', extensions: ['.js'], command: ['echo', 'formatting', '$FILE'] },
      { name: 'disabled', extensions: ['.ts'], command: ['test'], disabled: true },
    ])
    executor = new FormatterExecutor({ registry })
  })

  it('应格式化文件', async () => {
    const result = await executor.format('test.js')
    assert.strictEqual(result.success, true)
    assert.strictEqual(result.formatter, 'test')
  })

  it('无匹配工具时应返回错�?, async () => {
    const result = await executor.format('test.py')
    assert.strictEqual(result.success, false)
    assert.ok(result.error.includes('No formatter'))
  })

  it('应使用指定工具格式化', async () => {
    const result = await executor.formatWith('test', 'test.js')
    assert.strictEqual(result.success, true)
  })

  it('工具不存在时应返回错�?, async () => {
    const result = await executor.formatWith('nonexistent', 'test.js')
    assert.strictEqual(result.success, false)
    assert.ok(result.error.includes('not found'))
  })

  it('禁用的工具应返回错误', async () => {
    const result = await executor.formatWith('disabled', 'test.ts')
    assert.strictEqual(result.success, false)
    assert.ok(result.error.includes('disabled'))
  })

  it('应批量格式化文件', async () => {
    const results = await executor.formatMany(['test.js', 'test.py'])
    assert.strictEqual(results.length, 2)
    assert.strictEqual(results[0].success, true)
    assert.strictEqual(results[1].success, false)
  })

  it('应获取格式化建议', () => {
    const suggestions = executor.getSuggestions('test.js')
    assert.ok(suggestions.length > 0)
    assert.strictEqual(suggestions[0].name, 'test')
  })

  it('应检查文件是否支持格式化', () => {
    assert.strictEqual(executor.isFormattable('test.js'), true)
    assert.strictEqual(executor.isFormattable('test.py'), false)
  })
})
