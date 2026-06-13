import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { schema, validateToolInput } from './ToolSchema.mjs'
import { createTool, CustomToolLoader } from './CustomToolLoader.mjs'
import { createToolContext, ToolExecutor } from './ToolContext.mjs'

describe('ToolSchema', () => {
  it('validates strings', () => {
    const s = schema.string()
    assert.ok(s.validate('hello').valid)
    assert.ok(!s.validate(123).valid)
    assert.ok(!s.validate(null).valid)
  })

  it('validates numbers', () => {
    const s = schema.number()
    assert.ok(s.validate(42).valid)
    assert.ok(!s.validate('hello').valid)
    assert.ok(s.validate(3.14).valid)
  })

  it('validates integers', () => {
    const s = schema.number().int()
    assert.ok(s.validate(42).valid)
    assert.ok(!s.validate(3.14).valid)
  })

  it('validates booleans', () => {
    const s = schema.boolean()
    assert.ok(s.validate(true).valid)
    assert.ok(s.validate(false).valid)
    assert.ok(!s.validate('true').valid)
  })

  it('validates arrays', () => {
    const s = schema.array(schema.string())
    assert.ok(s.validate(['a', 'b']).valid)
    assert.ok(!s.validate([1, 2]).valid)
    assert.ok(!s.validate('not array').valid)
  })

  it('validates objects', () => {
    const s = schema.object({
      name: schema.string(),
      age: schema.number(),
    }, { required: ['age'] })
    assert.ok(s.validate({ name: 'test', age: 25 }).valid)
    assert.ok(!s.validate({ name: 'test' }).valid)
  })

  it('validates required fields', () => {
    const s = schema.object({
      name: schema.string(),
    }, { required: ['name'] })
    assert.ok(s.validate({ name: 'test' }).valid)
    assert.ok(!s.validate({}).valid)
  })

  it('validates string enums', () => {
    const s = schema.string().enum(['a', 'b', 'c'])
    assert.ok(s.validate('a').valid)
    assert.ok(!s.validate('d').valid)
  })

  it('validates number ranges', () => {
    const s = schema.number().min(0).max(100)
    assert.ok(s.validate(50).valid)
    assert.ok(!s.validate(-1).valid)
    assert.ok(!s.validate(101).valid)
  })

  it('allows undefined for optional fields', () => {
    const s = schema.string().optional()
    assert.ok(s.validate(undefined).valid)
    assert.ok(s.validate('hello').valid)
  })

  it('uses default values when input is absent', () => {
    const s = schema.string().default('default')
    const result = s.validate(undefined)
    assert.ok(result.valid)
    assert.strictEqual(result.value, 'default')
  })

  it('converts to JSON Schema', () => {
    const s = schema.string().describe('A string')
    const json = s.toJSONSchema()
    assert.strictEqual(json.type, 'string')
    assert.strictEqual(json.description, 'A string')
  })

  it('validates tool input', () => {
    const inputSchema = {
      name: schema.string(),
      count: schema.number().int(),
    }
    const result = validateToolInput(inputSchema, { name: 'test', count: 5 })
    assert.ok(result.valid)
    assert.strictEqual(result.data.name, 'test')
    assert.strictEqual(result.data.count, 5)
  })

  it('collects tool input validation errors', () => {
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

  it('creates tools from definitions', () => {
    const tool = createTool({
      name: 'test',
      description: 'Test tool',
      args: { input: schema.string() },
      execute: async (args) => `Result: ${args.input}`,
    })
    assert.strictEqual(tool.name, 'test')
    assert.strictEqual(tool.description, 'Test tool')
  })

  it('rejects definitions without descriptions', () => {
    assert.throws(() => createTool({ execute: async () => {} }), /description/)
  })

  it('rejects definitions without execute functions', () => {
    assert.throws(() => createTool({ description: 'test' }), /execute/)
  })

  it('rejects unsafe tool definition names', () => {
    assert.throws(
      () => createTool({ name: 'bad/name', description: 'test', execute: async () => 'ok' }),
      /Tool name contains invalid characters/
    )
  })

  it('keeps missing custom tool directories compatible', async () => {
    const tools = await loader.loadFromDirectory(join(tempDir, 'missing-tools'))
    assert.strictEqual(tools.size, 0)
  })

  it('loads tools from an ESM directory', async () => {
    const toolsDir = join(tempDir, '.cc', 'tools')
    mkdirSync(toolsDir, { recursive: true })

    writeFileSync(join(toolsDir, 'test.mjs'), `
      export default {
        description: 'Test tool',
        execute: async (args) => 'Result: ' + args.input,
      }
    `)

    const tools = await loader.loadFromDirectory(toolsDir)
    assert.ok(tools.has('test'))
  })

  it('fails explicitly when a custom tool source path is not a directory', async () => {
    const toolsPath = join(tempDir, 'tools-file')
    writeFileSync(toolsPath, 'not a directory')

    await assert.rejects(
      () => loader.loadFromDirectory(toolsPath),
      /Custom tool source is not a directory/
    )
  })

  it('fails explicitly when a custom tool module is malformed', async () => {
    const toolsDir = join(tempDir, '.cc', 'broken-tools')
    mkdirSync(toolsDir, { recursive: true })
    writeFileSync(join(toolsDir, 'broken.mjs'), 'export const nope =')

    await assert.rejects(
      () => loader.loadFromDirectory(toolsDir),
      /Failed to load tool from .*broken\.mjs/
    )
  })

  it('fails explicitly when a custom tool object lacks a handler', async () => {
    const toolsDir = join(tempDir, '.cc', 'invalid-tools')
    mkdirSync(toolsDir, { recursive: true })
    writeFileSync(join(toolsDir, 'invalid.mjs'), `
      export default { description: 'Missing handler' }
    `)

    await assert.rejects(
      () => loader.loadFromDirectory(toolsDir),
      /must export an execute or handler function/
    )
  })

  it('rejects runtime custom tools without callable handlers', () => {
    assert.throws(
      () => loader.register('bad_runtime', null),
      /handler must be a function/
    )
  })

  it('rejects unsafe runtime custom tool names', () => {
    assert.throws(
      () => loader.register('bad/name', async () => 'ok'),
      /Tool name contains invalid characters/
    )
  })

  it('rejects unsafe custom tool names exported by modules', async () => {
    const toolsDir = join(tempDir, '.cc', 'unsafe-tools')
    mkdirSync(toolsDir, { recursive: true })
    writeFileSync(join(toolsDir, 'unsafe.mjs'), `
      export default { name: 'bad/name', description: 'Bad name', execute: async () => 'ok' }
    `)

    await assert.rejects(
      () => loader.loadFromDirectory(toolsDir),
      /Tool name contains invalid characters/
    )
  })

  it('validates tool input', () => {
    const tool = {
      name: 'test',
      inputSchema: { input: schema.string() },
    }
    const valid = loader.validateInput(tool, { input: 'hello' })
    assert.ok(valid.valid)

    const invalid = loader.validateInput(tool, { input: 123 })
    assert.ok(!invalid.valid)
  })

  it('executes tools', async () => {
    const tool = {
      name: 'test',
      inputSchema: { input: schema.string() },
      handler: async (args) => `Result: ${args.input}`,
    }
    const result = await loader.execute(tool, { input: 'hello' })
    assert.strictEqual(result.output, 'Result: hello')
    assert.strictEqual(result.isError, undefined)
  })

  it('returns errors from failed execution', async () => {
    const tool = {
      name: 'test',
      inputSchema: {},
      handler: async () => { throw new Error('Test error') },
    }
    const result = await loader.execute(tool, {})
    assert.ok(result.isError)
    assert.ok(result.output.includes('Test error'))
  })

  it('returns validation errors from invalid input', async () => {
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
  it('creates tool context', () => {
    const ctx = createToolContext({
      agent: 'build',
      sessionID: 'session123',
      directory: '/test',
    })
    assert.strictEqual(ctx.agent, 'build')
    assert.strictEqual(ctx.sessionID, 'session123')
    assert.strictEqual(ctx.directory, '/test')
  })

  it('uses defaults', () => {
    const ctx = createToolContext()
    assert.strictEqual(ctx.agent, 'build')
    assert.ok(ctx.directory)
  })

  it('gets context', () => {
    const executor = new ToolExecutor({
      context: { agent: 'test', sessionID: '123' },
    })
    const ctx = executor.getContext()
    assert.strictEqual(ctx.agent, 'test')
    assert.strictEqual(ctx.sessionID, '123')
  })

  it('updates context', () => {
    const executor = new ToolExecutor({
      context: { agent: 'test' },
    })
    executor.updateContext({ sessionID: '123' })
    const ctx = executor.getContext()
    assert.strictEqual(ctx.sessionID, '123')
  })
})
