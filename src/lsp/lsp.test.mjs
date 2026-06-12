// ============================================================
// LSP 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { LSPRegistry, resetLSPRegistry } from './LSPRegistry.mjs'
import { LSPClient, LSPClientStatus } from './LSPClient.mjs'
import { getBuiltinLSPServers, typescript, pyright, gopls, rustAnalyzer } from './builtin-servers.mjs'

describe('LSPRegistry', () => {
  let registry

  beforeEach(() => {
    resetLSPRegistry()
    registry = new LSPRegistry()
  })

  it('应注�?LSP 服务�', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    assert.ok(registry.has('test'))
  })

  it('注册重复服务器应抛出错误', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    assert.throws(() => {
      registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    })
  })

  it('应批量注册服务器', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    assert.ok(registry.has('a'))
    assert.ok(registry.has('b'))
  })

  it('应列出所有服务器', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    assert.strictEqual(registry.list().length, 2)
  })

  it('应列出启用的服务�', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'], disabled: true },
    ])
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应根据扩展名查找服务�', () => {
    registry.registerAll([
      { name: 'typescript', extensions: ['.ts', '.js'], command: ['tsls'] },
      { name: 'rust', extensions: ['.rs'], command: ['rust-analyzer'] },
    ])
    const tsServers = registry.findByExtension('test.ts')
    assert.strictEqual(tsServers.length, 1)
    assert.strictEqual(tsServers[0].name, 'typescript')

    const rsServers = registry.findByExtension('test.rs')
    assert.strictEqual(rsServers.length, 1)
    assert.strictEqual(rsServers[0].name, 'rust')
  })

  it('应查找第一个匹配的服务�', () => {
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

  it('应搜索服务器', () => {
    registry.registerAll([
      { name: 'typescript', extensions: ['.ts'], command: ['tsls'] },
      { name: 'pyright', extensions: ['.py'], command: ['pyright'] },
    ])
    const results = registry.search('typescript')
    assert.strictEqual(results.length, 1)
    assert.strictEqual(results[0].name, 'typescript')
  })

  it('应设置全局禁用', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    registry.setGlobalDisabled(true)
    assert.strictEqual(registry.listEnabled().length, 0)
    registry.setGlobalDisabled(false)
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应禁用特定服务器', () => {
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

  it('应获取状态摘�', () => {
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

describe('LSPClient', () => {
  it('应创建客户端', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo', 'hello'],
    })
    assert.strictEqual(client.name, 'test')
    assert.strictEqual(client.status, LSPClientStatus.DISCONNECTED)
  })

  it('应获取状�', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo'],
    })
    const status = client.getStatus()
    assert.strictEqual(status.name, 'test')
    assert.strictEqual(status.status, LSPClientStatus.DISCONNECTED)
  })

  it('应获取诊断信�', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo'],
    })
    const diagnostics = client.getDiagnostics('/test.js')
    assert.ok(Array.isArray(diagnostics))
    assert.strictEqual(diagnostics.length, 0)
  })

  it('应清除诊断信�', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo'],
    })
    client.clearDiagnostics('/test.js')
    assert.strictEqual(client.getDiagnostics('/test.js').length, 0)
  })
})

describe('Built-in LSP Servers', () => {
  it('应包含所有内置服务器', () => {
    const servers = getBuiltinLSPServers()
    assert.ok(servers.length >= 10)
  })

  it('应包�?typescript', () => {
    assert.ok(typescript)
    assert.ok(typescript.extensions.includes('.ts'))
    assert.ok(typescript.extensions.includes('.js'))
  })

  it('应包�?pyright', () => {
    assert.ok(pyright)
    assert.ok(pyright.extensions.includes('.py'))
  })

  it('应包�?gopls', () => {
    assert.ok(gopls)
    assert.ok(gopls.extensions.includes('.go'))
  })

  it('应包�?rust-analyzer', () => {
    assert.ok(rustAnalyzer)
    assert.ok(rustAnalyzer.extensions.includes('.rs'))
  })
})
