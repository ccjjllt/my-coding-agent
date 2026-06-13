// ============================================================
// Config 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  validateConfig,
  getDefaultConfig,
  CONFIG_FIELDS,
} from './ConfigSchema.mjs'
import { ConfigLoader } from './ConfigLoader.mjs'
import { ConfigMerger } from './ConfigMerger.mjs'
import { VariableSubstitution } from './VariableSubstitution.mjs'

describe('ConfigSchema', () => {
  it('应获取默认配', () => {
    const config = getDefaultConfig()
    assert.ok(config)
    assert.strictEqual(typeof config, 'object')
  })

  it('默认配置应包含必要字', () => {
    const config = getDefaultConfig()
    assert.ok('$schema' in config || config.$schema !== undefined)
    assert.ok('default_agent' in config || config.default_agent !== undefined)
    assert.ok('permission' in config || config.permission !== undefined)
    assert.ok('compaction' in config || config.compaction !== undefined)
  })

  it('验证空对象应通过', () => {
    const result = validateConfig({})
    assert.strictEqual(result.valid, true)
  })

  it('验证有效配置应通过', () => {
    const config = {
      model: 'anthropic/claude-3',
      default_agent: 'build',
      permission: { bash: 'allow' },
    }
    const result = validateConfig(config)
    assert.strictEqual(result.valid, true)
  })

  it('验证字符串 permission 应通过', () => {
    const result = validateConfig({ permission: 'allow' })
    assert.strictEqual(result.valid, true)
  })

  it('验证无效 model 格式应失', () => {
    const config = {
      model: 'invalid-model',
    }
    const result = validateConfig(config)
    assert.strictEqual(result.valid, false)
    assert.ok(result.errors.some(e => e.includes('model')))
  })

  it('验证无效 share 值应失败', () => {
    const config = {
      share: 'invalid',
    }
    const result = validateConfig(config)
    assert.strictEqual(result.valid, false)
    assert.ok(result.errors.some(e => e.includes('share')))
  })

  it('验证 compaction 配置应通过', () => {
    const config = {
      compaction: {
        auto: true,
        prune: false,
        tail_turns: 3,
      },
    }
    const result = validateConfig(config)
    assert.strictEqual(result.valid, true)
  })

  it('验证非对象输入应失败', () => {
    const result = validateConfig('not an object')
    assert.strictEqual(result.valid, false)
  })
})

describe('ConfigLoader', () => {
  let tempDir
  let loader

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'config-test-'))
    loader = new ConfigLoader({ cwd: tempDir, globalDir: join(tempDir, 'global') })
  })

  it('应加载默认配', async () => {
    const config = await loader.load()
    assert.ok(config)
    assert.strictEqual(typeof config, 'object')
  })

  it('应加载项目配置文', async () => {
    const configPath = join(tempDir, 'cc.json')
    writeFileSync(configPath, JSON.stringify({
      model: 'test/model',
      permission: { bash: 'deny' },
    }))

    const config = await loader.loadProject()
    assert.strictEqual(config.model, 'test/model')
    assert.deepStrictEqual(config.permission, { bash: 'deny' })
  })

  it('应解?JSONC 格式', async () => {
    const configPath = join(tempDir, 'cc.jsonc')
    writeFileSync(configPath, `{
      // 这是注释
      "model": "test/model",
      /* 多行注释 */
      "permission": { "bash": "allow" }
    }`)

    const config = await loader.loadProject()
    assert.strictEqual(config.model, 'test/model')
  })

  it('JSONC 注释解析不应破坏 URL 字符串', async () => {
    const configPath = join(tempDir, 'mimocode.jsonc')
    writeFileSync(configPath, `{
      "model": "mimo/mimo-v2.5-pro",
      "provider": {
        "mimo": {
          "options": {
            "baseURL": "https://example.com/v1" // endpoint
          }
        }
      }
    }`)

    const config = await loader.loadProject()
    assert.strictEqual(config.provider.mimo.options.baseURL, 'https://example.com/v1')
  })

  it('更靠近 cwd 的项目配置应覆盖父目录配置', async () => {
    const child = join(tempDir, 'child')
    mkdirSync(child)
    writeFileSync(join(tempDir, 'mimocode.json'), JSON.stringify({ model: 'parent/model' }))
    writeFileSync(join(child, 'mimocode.json'), JSON.stringify({ model: 'child/model' }))

    const childLoader = new ConfigLoader({ cwd: child, globalDir: join(tempDir, 'global') })
    const config = await childLoader.loadProject()
    assert.strictEqual(config.model, 'child/model')
  })

  it('环境变量应覆盖项目配置', async () => {
    writeFileSync(join(tempDir, 'mimocode.json'), JSON.stringify({ model: 'project/model' }))
    process.env.CHOVY_MODEL = 'env/model'
    try {
      const config = await loader.load()
      assert.strictEqual(config.model, 'env/model')
    } finally {
      delete process.env.CHOVY_MODEL
    }
  })

  it('应从环境变量加载配置', () => {
    process.env.cc_MODEL = 'env/model'
    const config = loader.loadFromEnv()
    assert.strictEqual(config.model, 'env/model')
    delete process.env.cc_MODEL
  })

  it('应合并多个配', async () => {
    const configPath = join(tempDir, 'cc.json')
    writeFileSync(configPath, JSON.stringify({
      model: 'project/model',
      permission: { bash: 'allow' },
    }))

    const config = await loader.load()
    assert.strictEqual(config.model, 'project/model')
  })

  it('resolves relative file references from config files', async () => {
    writeFileSync(join(tempDir, 'api-key.txt'), 'secret-key\n')
    writeFileSync(join(tempDir, 'mimocode.json'), JSON.stringify({ apiKey: '{file:api-key.txt}' }))

    const config = await loader.loadProject()

    assert.strictEqual(config.apiKey, 'secret-key')
  })

  it('fails explicitly when config file references cannot be read', async () => {
    writeFileSync(join(tempDir, 'mimocode.json'), JSON.stringify({ apiKey: '{file:missing-key.txt}' }))

    await assert.rejects(
      () => loader.loadProject(),
      /Failed to read config file reference missing-key\.txt/
    )
  })

  it('fails explicitly when config environment references are missing', async () => {
    delete process.env.MISSING_CHOVY_CONFIG_SECRET
    writeFileSync(join(tempDir, 'mimocode.json'), JSON.stringify({ apiKey: '{env:MISSING_CHOVY_CONFIG_SECRET}' }))

    await assert.rejects(
      () => loader.loadProject(),
      /Missing environment variable reference MISSING_CHOVY_CONFIG_SECRET/
    )
  })
})

describe('ConfigMerger', () => {
  let merger

  beforeEach(() => {
    merger = new ConfigMerger()
  })

  it('应合并空对象', () => {
    const result = merger.merge({}, {})
    assert.deepStrictEqual(result, {})
  })

  it('应合并简单对', () => {
    const result = merger.merge({ a: 1 }, { b: 2 })
    assert.deepStrictEqual(result, { a: 1, b: 2 })
  })

  it('应覆盖相同字', () => {
    const result = merger.merge({ a: 1 }, { a: 2 })
    assert.strictEqual(result.a, 2)
  })

  it('应深度合并嵌套对', () => {
    const result = merger.merge(
      { a: { b: 1, c: 2 } },
      { a: { b: 3 } }
    )
    assert.deepStrictEqual(result.a, { b: 3, c: 2 })
  })

  it('应合?instructions 数组（去重）', () => {
    const result = merger.merge(
      { instructions: ['a.md', 'b.md'] },
      { instructions: ['b.md', 'c.md'] }
    )
    assert.deepStrictEqual(result.instructions, ['a.md', 'b.md', 'c.md'])
  })

  it('应合?plugin 数组（去重）', () => {
    const result = merger.merge(
      { plugin: ['plugin-a'] },
      { plugin: ['plugin-b'] }
    )
    assert.deepStrictEqual(result.plugin, ['plugin-a', 'plugin-b'])
  })

  it('应合并多个配', () => {
    const result = merger.mergeAll(
      { a: 1 },
      { b: 2 },
      { c: 3 }
    )
    assert.deepStrictEqual(result, { a: 1, b: 2, c: 3 })
  })

  it('应计算配置差', () => {
    const diff = merger.diff(
      { a: 1, b: 2 },
      { a: 1, b: 3 }
    )
    assert.deepStrictEqual(diff, { b: { from: 2, to: 3 } })
  })

  it('应应用补', () => {
    const result = merger.applyPatch(
      { a: 1, b: 2 },
      { b: 3, c: 4 }
    )
    assert.deepStrictEqual(result, { a: 1, b: 3, c: 4 })
  })

  it('应过?undefined ', () => {
    const result = merger.filterUndefined({
      a: 1,
      b: undefined,
      c: { d: undefined, e: 2 },
    })
    assert.deepStrictEqual(result, { a: 1, c: { e: 2 } })
  })
})

describe('VariableSubstitution', () => {
  let substitutor

  beforeEach(() => {
    substitutor = new VariableSubstitution({ basePath: process.cwd() })
  })

  it('应替换环境变', () => {
    process.env.TEST_VAR = 'hello'
    const result = substitutor._replaceString('{env:TEST_VAR}')
    assert.strictEqual(result, 'hello')
    delete process.env.TEST_VAR
  })

  it('未设置的环境变量应返回空字符', () => {
    const result = substitutor._replaceString('{env:NONEXISTENT_VAR}')
    assert.strictEqual(result, '')
  })

  it('应替换字符串中的变量', () => {
    process.env.MODEL = 'gpt-4'
    const result = substitutor._replaceString('model is {env:MODEL}')
    assert.strictEqual(result, 'model is gpt-4')
    delete process.env.MODEL
  })

  it('应处理非字符串', () => {
    const result = substitutor._processValue(42)
    assert.strictEqual(result, 42)
  })

  it('应处理数组中的变', () => {
    process.env.A = '1'
    process.env.B = '2'
    const result = substitutor._processValue(['{env:A}', '{env:B}'])
    assert.deepStrictEqual(result, ['1', '2'])
    delete process.env.A
    delete process.env.B
  })

  it('应处理嵌套对象中的变', () => {
    process.env.X = 'value'
    const result = substitutor._processValue({
      key: '{env:X}',
      nested: { key2: '{env:X}' },
    })
    assert.deepStrictEqual(result, {
      key: 'value',
      nested: { key2: 'value' },
    })
    delete process.env.X
  })

  it('应检测字符串中的变量', () => {
    assert.strictEqual(VariableSubstitution.hasVariable('{env:VAR}'), true)
    assert.strictEqual(VariableSubstitution.hasVariable('{file:path}'), true)
    assert.strictEqual(VariableSubstitution.hasVariable('no variables'), false)
  })

  it('应提取变量引', () => {
    const vars = VariableSubstitution.extractVariables('{env:VAR1} and {file:test.txt}')
    assert.deepStrictEqual(vars, [
      { type: 'env', name: 'VAR1' },
      { type: 'file', name: 'test.txt' },
    ])
  })
})
