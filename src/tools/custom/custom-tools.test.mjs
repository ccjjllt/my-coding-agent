// ============================================================
// Custom Tools 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { schema, validateToolInput } from './ToolSchema.mjs'
import { createTool, CustomToolLoader } from './CustomToolLoader.mjs'
import { createToolContext, ToolExecutor } from './ToolContext.mjs'

describe('ToolSchema', () => {
  it('应验证字符串', () => {
    const s = schema.string()
    assert.ok(s.validate('hello').valid)
    assert.ok(!s.validate(123).valid)
    assert.ok(!s.validate(null).valid)
  })

  it('应验证数�?, () => {
    const s = schema.number()
    assert.ok(s.validate(42).valid)
    assert.ok(!s.validate('hello').valid)
    assert.ok(s.validate(3.14).valid)
  })

  it('应验证整�?, () => {
    const s = schema.number().int()
    assert.ok(s.validate(42).valid)
    assert.ok(!s.validate(3.14).valid)
  })

  it('应验证布尔�?, () => {
    const s = schema.boolean()
    assert.ok(s.validate(true).valid)
    assert.ok(s.validate(false).valid)
    assert.ok(!s.validate('true').valid)
  })

  it('应验证数�?, () => {
    const s = schema.array(schema.string())
    assert.ok(s.validate(['a', 'b']).valid)
    assert.ok(!s.validate([1, 2]).valid)
    assert.ok(!s.validate('not array').valid)
  })

  it('应验证对�?, () => {
    const s = schema.object({
      name: schema.string(),
      age: schema.number(),
    }, { required: ['age'] })
    assert.ok(s.validate({ name: 'test', age: 25 }).valid)
    assert.ok(!s.validate({ name: 'test' }).valid) // 缺少 age
  })

  it('应验证必填字�?, () => {
    const s = schema.object({
      name: schema.string(),
    }, { required: ['name'] })
    assert.ok(s.validate({ name: 'test' }).valid)
    assert.ok(!s.validate({}).valid)
  })

  it('应验证字符串枚举', () => {
    const s = schema.string().enum(['a', 'b', 'c'])
    assert.ok(s.validate('a').valid)
    assert.ok(!s.validate('d').valid)
  })

  it('应验证数字范�?, () => {
    const s = schema.number().min(0).max(100)
    assert.ok(s.validate(50).valid)
    assert.ok(!s.validate(-1).valid)
    assert.ok(!s.validate(101).valid)
  })

  it('可选字段应允许 undefined', () => {
    const s = schema.string().optional()
    assert.ok(s.validate(undefined).valid)
    assert.ok(s.validate('hello').valid)
  })

  it('默认值应在未提供时使�?, () => {
    const s = schema.string().default('default')
    const result = s.validate(undefined)
    assert.ok(result.valid)
    assert.strictEqual(result.value, 'default')
  })

  it('应转换为 JSON Schema', () => {
    const s = schema.string().describe('A string')
    const json = s.toJSONSchema()
    assert.strictEqual(json.type, 'string')
    assert.strictEqual(json.description, 'A string')
  })

  it('应验证工具输�?, () => {
    const inputSchema = {
      name: schema.string(),
      count: schema.number().int(),
    }
    const result = validateToolInput(inputSchema, { name: 'test', count: 5 })
    assert.ok(result.valid)
    assert.strictEqual(result.data.name, 'test')
    assert.strictEqual(result.data.count, 5)
  })

  it('工具输入验证应捕获错�?, () => {
    const inputSchema = {
      name: schema.string(),
      count: schema.number(),
    }
    const result = validateToolInput(inputSchema, { name: 'test', count: 'not a number' })
    assert.ok(!result.valid)
    assert.ok(result.errors.length > 0)
  })
})

describe('CustomToolLoader', () => {
  let tempDir
  let loader

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'custom-tools-test-'))
    loader = new CustomToolLoader({ cwd: tempDir, globalDir: join(tempDir, 'global') })
  })

  it('应创建工�?, () => {
    const tool = createTool({
      name: 'test',
      description: 'Test tool',
      args: { input: schema.string() },
      execute: async (args) => `Result: ${args.input}`,
    })
    assert.strictEqual(tool.name, 'test')
    assert.strictEqual(tool.description, 'Test tool')
  })

  it('缺少描述应抛出错�?, () => {
    assert.throws(() => createTool({ execute: async () => {} }), /description/)
  })

  it('缺少 execute 应抛出错�?, () => {
    assert.throws(() => createTool({ description: 'test' }), /execute/)
  })

  it('应从空目录加�?, async () => {
    const tools = await loader.loadFromDirectory(join(tempDir, 'empty'))
    assert.strictEqual(tools.size, 0)
  })

  it('应从目录加载工具', async () => {
    const toolsDir = join(tempDir, '.cc', 'tools')
    const { mkdirSync } = await import('fs')
    mkdirSync(toolsDir, { recursive: true })

    writeFileSync(join(toolsDir, 'test.js'), `
      module.exports = {
        description: 'Test tool',
        execute: async (args) => 'Result: ' + args.input,
      }
    `)

    const tools = await loader.loadFromDirectory(toolsDir)
    assert.ok(tools.has('test'))
  })

  it('应验证工具输�?, () => {
    const tool = {
      name: 'test',
      inputSchema: { input: schema.string() },
    }
    const valid = loader.validateInput(tool, { input: 'hello' })
    assert.ok(valid.valid)

    const invalid = loader.validateInput(tool, { input: 123 })
    assert.ok(!invalid.valid)
  })

  it('应执行工�?, async () => {
    const tool = {
      name: 'test',
      inputSchema: { input: schema.string() },
      handler: async (args) => `Result: ${args.input}`,
    }
    const result = await loader.execute(tool, { input: 'hello' })
    assert.strictEqual(result.output, 'Result: hello')
    assert.strictEqual(result.isError, undefined)
  })

  it('执行失败应返回错�?, async () => {
    const tool = {
      name: 'test',
      inputSchema: {},
      handler: async () => { throw new Error('Test error') },
    }
    const result = await loader.execute(tool, {})
    assert.ok(result.isError)
    assert.ok(result.output.includes('Test error'))
  })

  it('输入验证失败应返回错�?, async () => {
    const tool = {
      name: 'test',
      inputSchema: { input: schema.number() },
      handler: async () => 'ok',
    }
    const result = await loader.execute(tool, { input: 'not a number' })
    assert.ok(result.isError)
    assert.ok(result.output.includes('Validation error'))
  })
})

describe('ToolContext', () => {
  it('应创建工具上下文', () => {
    const ctx = createToolContext({
      agent: 'build',
      sessionID: 'session123',
      directory: '/test',
    })
    assert.strictEqual(ctx.agent, 'build')
    assert.strictEqual(ctx.sessionID, 'session123')
    assert.strictEqual(ctx.directory, '/test')
  })

  it('应使用默认�?, () => {
    const ctx = createToolContext()
    assert.strictEqual(ctx.agent, 'build')
    assert.ok(ctx.directory)
  })

  it('应获取上下文', () => {
    const executor = new ToolExecutor({
      context: { agent: 'test', sessionID: '123' },
    })
    const ctx = executor.getContext()
    assert.strictEqual(ctx.agent, 'test')
    assert.strictEqual(ctx.sessionID, '123')
  })

  it('应更新上下文', () => {
    const executor = new ToolExecutor({
      context: { agent: 'test' },
    })
    executor.updateContext({ sessionID: '123' })
    const ctx = executor.getContext()
    assert.strictEqual(ctx.sessionID, '123')
  })
})
