// ============================================================
// Tool System 测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { ToolRegistry, ToolPermission, resetToolRegistry } from './ToolRegistry.mjs'
import { ToolPermissions, resetToolPermissions } from './ToolPermissions.mjs'
import { getCoreTools } from './core/index.mjs'
import { getExtendedTools } from './extended/index.mjs'
import { CustomToolManager, resetCustomToolManager } from './custom/index.mjs'
import { buildTool } from '../types/index.mjs'

describe('ToolRegistry', () => {
  let registry

  beforeEach(() => {
    resetToolRegistry()
    registry = new ToolRegistry()
  })

  it('应注册工�', () => {
    registry.register({ name: 'test', description: 'Test tool', inputSchema: {}, call: async () => ({}) })
    assert.ok(registry.has('test'))
  })

  it('注册重复工具应抛出错�', () => {
    registry.register({ name: 'test', description: 'Test', inputSchema: {}, call: async () => ({}) })
    assert.throws(() => {
      registry.register({ name: 'test', description: 'Test', inputSchema: {}, call: async () => ({}) })
    }, /already registered/)
  })

  it('rejects unsafe tool names and aliases', () => {
    assert.throws(
      () => registry.register({ name: 'bad/name', description: 'Bad', inputSchema: {}, call: async () => ({}) }),
      /Tool name contains invalid characters/
    )
    assert.throws(
      () => registry.alias('Bash', 'bad/name'),
      /Tool alias contains invalid characters/
    )
  })

  it('应注册别�', () => {
    registry.register({ name: 'bash', description: 'Bash', inputSchema: {}, call: async () => ({}) })
    registry.alias('bash', 'sh')
    assert.ok(registry.has('sh'))
    assert.strictEqual(registry.get('sh').name, 'bash')
  })

  it('应批量注册工�', () => {
    const tools = getCoreTools()
    registry.registerAll(tools)
    assert.ok(registry.has('Bash'))
    assert.ok(registry.has('FileRead'))
    assert.ok(registry.has('FileWrite'))
    assert.ok(registry.has('FileEdit'))
    assert.ok(registry.has('Grep'))
    assert.ok(registry.has('Glob'))
  })

  it('应列出所有工�', () => {
    registry.registerAll(getCoreTools())
    const list = registry.list()
    assert.ok(list.length >= 6)
  })

  it('应列出启用的工具', () => {
    registry.registerAll(getCoreTools())
    const enabled = registry.listEnabled()
    assert.ok(enabled.length >= 6)
  })

  it('应按分类列出工具', () => {
    registry.registerAll(getCoreTools())
    registry.registerAll(getExtendedTools())
    const byCategory = registry.listByCategory()
    assert.ok(byCategory.exec)
    assert.ok(byCategory.file)
    assert.ok(byCategory.info)
  })

  it('应搜索工�', () => {
    registry.registerAll(getCoreTools())
    const results = registry.search('bash')
    assert.ok(results.length > 0)
    assert.ok(results.some(t => t.name === 'Bash'))
  })

  it('应设置和检查权�', () => {
    registry.registerAll(getCoreTools())
    registry.setPermission('Bash', ToolPermission.DENY)
    const result = registry.checkPermission('Bash')
    assert.strictEqual(result.allowed, false)
  })

  it('应支持通配符权�', () => {
    registry.registerAll(getCoreTools())
    registry.setPermission('mcp_*', ToolPermission.DENY)
    registry.register({ name: 'mcp__server__tool', description: 'MCP', inputSchema: {}, call: async () => ({}) })
    const result = registry.checkPermission('mcp__server__tool')
    assert.strictEqual(result.allowed, false)
  })

  it('应获取过滤后的工具列�', () => {
    registry.registerAll(getCoreTools())
    registry.setPermission('Bash', ToolPermission.DENY)
    const filtered = registry.getFiltered({ Bash: ToolPermission.DENY })
    assert.ok(!filtered.some(t => t.name === 'Bash'))
  })

  it('应转换为 API 格式', () => {
    registry.registerAll(getCoreTools())
    const api = registry.toApiFormat()
    assert.ok(Array.isArray(api))
    assert.ok(api.length > 0)
    assert.ok(api[0].name)
    assert.ok(api[0].description)
    assert.ok(api[0].input_schema)
  })

  it('rejects unsafe tool names when converting explicit API tool lists', () => {
    assert.throws(
      () => registry.toApiFormat([{ name: 'bad/name', description: 'Bad', inputSchema: {} }]),
      /Tool name contains invalid characters/
    )
  })

  it('应执行工�', async () => {
    const testTool = buildTool({
      name: 'echo',
      description: 'Echo tool',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
      call: async (input) => ({ output: input.text }),
      checkPermission: async () => ({ allowed: true, reason: 'test' }),
    })
    registry.register(testTool)

    // 跳过权限检查直接测试执�
    const tool = registry.get('echo')
    const result = await tool.call({ text: 'hello' })
    assert.strictEqual(result.output, 'hello')
  })

  it('执行不存在的工具应抛出错�', async () => {
    await assert.rejects(() => registry.execute('nonexistent'), /not found/)
  })

  it('执行被拒绝的工具应抛出错�', async () => {
    registry.register({ name: 'test', description: 'Test', inputSchema: {}, call: async () => ({}) })
    registry.setPermission('test', ToolPermission.DENY)
    await assert.rejects(() => registry.execute('test'), /Permission denied/)
  })
})

describe('ToolPermissions', () => {
  let permissions

  beforeEach(() => {
    resetToolPermissions()
    permissions = new ToolPermissions()
  })

  it('应从配置加载规则', () => {
    permissions.loadFromConfig({ Bash: 'deny', FileRead: 'allow' })
    assert.strictEqual(permissions.getRule('Bash'), 'deny')
    assert.strictEqual(permissions.getRule('FileRead'), 'allow')
  })

  it('应设置和获取规则', () => {
    permissions.setRule('Bash', 'deny')
    assert.strictEqual(permissions.getRule('Bash'), 'deny')
  })

  it('应删除规�', () => {
    permissions.setRule('Bash', 'deny')
    permissions.removeRule('Bash')
    assert.strictEqual(permissions.getRule('Bash'), undefined)
  })

  it('应清空所有规�', () => {
    permissions.setRule('Bash', 'deny')
    permissions.setRule('FileRead', 'allow')
    permissions.clearRules()
    assert.strictEqual(permissions.getRule('Bash'), undefined)
  })

  it('应设置默认权�', () => {
    permissions.setDefault('deny')
    const result = permissions.check('unknown_tool')
    assert.strictEqual(result.allowed, false)
  })

  it('应精确匹配工�', () => {
    permissions.setRule('Bash', 'deny')
    const result = permissions.check('Bash')
    assert.strictEqual(result.allowed, false)
  })

  it('应支持通配符匹�', () => {
    permissions.setRule('mcp_*', 'deny')
    const result = permissions.check('mcp__server__tool')
    assert.strictEqual(result.allowed, false)
  })

  it('通配符最长匹配优�', () => {
    permissions.setRule('mcp_*', 'allow')
    permissions.setRule('mcp__server_*', 'deny')
    const result = permissions.check('mcp__server__tool')
    assert.strictEqual(result.allowed, false)
  })

  it('应批量检查权�', () => {
    permissions.setRule('Bash', 'deny')
    permissions.setRule('FileRead', 'allow')
    const results = permissions.checkMultiple(['Bash', 'FileRead', 'unknown'])
    assert.strictEqual(results.Bash.allowed, false)
    assert.strictEqual(results.FileRead.allowed, true)
  })

  it('应导出为配置格式', () => {
    permissions.setRule('Bash', 'deny')
    permissions.setRule('FileRead', 'allow')
    const config = permissions.toConfig()
    assert.strictEqual(config.Bash, 'deny')
    assert.strictEqual(config.FileRead, 'allow')
  })
})

describe('Core Tools', () => {
  it('应导出所有核心工�', () => {
    const tools = getCoreTools()
    assert.ok(tools.length === 6)
    const names = tools.map(t => t.name)
    assert.ok(names.includes('Bash'))
    assert.ok(names.includes('FileRead'))
    assert.ok(names.includes('FileWrite'))
    assert.ok(names.includes('FileEdit'))
    assert.ok(names.includes('Grep'))
    assert.ok(names.includes('Glob'))
  })

  it('Bash 工具应有正确的属�', () => {
    const tools = getCoreTools()
    const bash = tools.find(t => t.name === 'Bash')
    assert.strictEqual(bash.category, 'exec')
    assert.strictEqual(bash.isReadOnly(), false)
    assert.strictEqual(bash.isConcurrencySafe(), false)
  })

  it('FileRead 工具应为只读', () => {
    const tools = getCoreTools()
    const read = tools.find(t => t.name === 'FileRead')
    assert.strictEqual(read.isReadOnly(), true)
    assert.strictEqual(read.isConcurrencySafe(), true)
  })

  it('FileWrite 工具应为破坏�', () => {
    const tools = getCoreTools()
    const write = tools.find(t => t.name === 'FileWrite')
    assert.strictEqual(write.isDestructive(), true)
  })
})

describe('Extended Tools', () => {
  it('应导出所有扩展工�', () => {
    const tools = getExtendedTools()
    assert.ok(tools.length === 7)
    const names = tools.map(t => t.name)
    assert.ok(names.includes('WebFetch'))
    assert.ok(names.includes('WebSearch'))
    assert.ok(names.includes('TodoWrite'))
    assert.ok(names.includes('Question'))
    assert.ok(names.includes('Skill'))
    assert.ok(names.includes('NotebookEdit'))
    assert.ok(names.includes('LSP'))
  })

  it('LSP 工具应默认禁�', () => {
    const tools = getExtendedTools()
    const lsp = tools.find(t => t.name === 'LSP')
    assert.strictEqual(lsp.isEnabled(), false)
  })
})

describe('CustomToolManager', () => {
  let manager

  beforeEach(() => {
    resetCustomToolManager()
    manager = new CustomToolManager()
  })

  it('应注册自定义工具', () => {
    manager.register('my_tool', async () => 'result')
    assert.ok(manager.has('my_tool'))
  })

  it('注册重复工具应抛出错�', () => {
    manager.register('my_tool', async () => 'result')
    assert.throws(() => manager.register('my_tool', async () => 'result'), /already registered/)
  })

  it('应删除自定义工具', () => {
    manager.register('my_tool', async () => 'result')
    manager.unregister('my_tool')
    assert.ok(!manager.has('my_tool'))
  })

  it('应转换为工具定义', () => {
    manager.register('my_tool', async (input) => `Hello ${input.name}`, {
      description: 'My custom tool',
    })
    const defs = manager.toToolDefs()
    assert.ok(defs.length === 1)
    assert.strictEqual(defs[0].name, 'my_tool')
  })

  it('应从配置加载工具', () => {
    manager.loadFromConfig([
      { type: 'custom', name: 'tool1', handler: async () => '1' },
      { type: 'custom', name: 'tool2', handler: async () => '2' },
    ])
    assert.ok(manager.has('tool1'))
    assert.ok(manager.has('tool2'))
  })
})
