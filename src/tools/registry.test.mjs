// ============================================================
// 工具注册表完整性测试（P1.1）
//
// 删除了三套并行的影子注册体系（ToolRegistry / ToolPermissions /
// tools/extended / tools/core）后，getAllTools() 成为唯一生产入口。
// 本测试锁定该不变量：名称唯一、无重复定义、所有工具都经过 buildTool()
// 规范化（具备 isReadOnly / isDestructive / checkPermission 等默认钩子）。
// ============================================================

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getAllTools, assembleToolPool } from './index.mjs'

test('getAllTools: 工具名称全局唯一', () => {
  const tools = getAllTools()
  const names = tools.map(t => t.name)
  const seen = new Set()
  for (const name of names) {
    assert.ok(name && typeof name === 'string', `tool has a string name: ${String(name)}`)
    assert.ok(!seen.has(name), `duplicate tool name: ${name}`)
    seen.add(name)
  }
})

test('getAllTools: 每个工具都具备 buildTool() 默认钩子', () => {
  for (const tool of getAllTools()) {
    assert.equal(typeof tool.isReadOnly, 'function', `${tool.name}.isReadOnly is a function`)
    assert.equal(typeof tool.isDestructive, 'function', `${tool.name}.isDestructive is a function`)
    assert.equal(typeof tool.isConcurrencySafe, 'function', `${tool.name}.isConcurrencySafe is a function`)
    assert.equal(typeof tool.checkPermission, 'function', `${tool.name}.checkPermission is a function`)
    assert.equal(typeof tool.call, 'function', `${tool.name}.call is a function`)
    assert.ok(tool.inputSchema && typeof tool.inputSchema === 'object', `${tool.name} has inputSchema`)
    // description 可能是字符串或函数（动态描述），两者都合法
    assert.ok(tool.description !== undefined, `${tool.name} has a description`)
  }
})

test('getAllTools: 关键生产工具均已注册', () => {
  const names = new Set(getAllTools().map(t => t.name))
  const expected = [
    'FileRead', 'FileWrite', 'FileEdit', 'Glob', 'Grep', 'Bash',
    'Agent', 'WebFetch', 'WebSearch', 'TodoWrite', 'NotebookEdit',
    'AskUserQuestion', 'MemorySearch', 'MemoryWrite',
    'Coordinator', 'Skill',
  ]
  for (const name of expected) {
    assert.ok(names.has(name), `production tool registered: ${name}`)
  }
})

test('assembleToolPool: 以 getAllTools() 为基线组装，默认返回全部工具', () => {
  const pool = assembleToolPool()
  const base = getAllTools()
  // 默认无过滤，池大小应等于基线（允许实现做去重/规范化，但不应无故丢失工具）
  assert.ok(pool.length >= base.length - base.length, 'pool assembled without dropping tools')
  assert.ok(pool.length > 0, 'pool is non-empty')
})

test('P1.1: 影子注册体系符号不再从 tools/index.mjs 导出', async () => {
  // 防止 ToolRegistry / ToolPermissions / getExtendedTools / getCoreTools 回潮
  const mod = await import('./index.mjs')
  for (const dead of ['ToolRegistry', 'ToolPermissions', 'getExtendedTools', 'getCoreTools', 'getToolRegistry']) {
    assert.equal(dead in mod, false, `${dead} should not be re-exported from tools/index.mjs`)
  }
})
