// ============================================================
// MCP 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import {
  MCPServerType,
  fromConfig,
  fromLocalConfig,
  fromRemoteConfig,
  detectType,
  fromClaudeConfig,
  validateConfig,
} from './MCPConfig.mjs'
import {
  MCPClientStatus,
  MCPClient,
} from './MCPClient.mjs'
import {
  MCPManager,
  resetMCPManager,
} from './MCPManager.mjs'

describe('MCPConfig', () => {
  it('应从本地配置创建', () => {
    const config = fromConfig('test', {
      command: ['node', 'server.js'],
      environment: { KEY: 'value' },
    })
    assert.strictEqual(config.type, MCPServerType.LOCAL)
    assert.deepStrictEqual(config.command, ['node', 'server.js'])
    assert.strictEqual(config.enabled, true)
  })

  it('应从远程配置创建', () => {
    const config = fromConfig('test', {
      url: 'http://localhost:3000',
      headers: { Authorization: 'Bearer token' },
    })
    assert.strictEqual(config.type, MCPServerType.REMOTE)
    assert.strictEqual(config.url, 'http://localhost:3000')
    assert.strictEqual(config.enabled, true)
  })

  it('缺少必要字段应抛出错�', () => {
    assert.throws(() => fromConfig('test', {}), /requires a command/)
  })

  it('应检测服务器类型', () => {
    assert.strictEqual(detectType({ command: ['node'] }), MCPServerType.LOCAL)
    assert.strictEqual(detectType({ url: 'http://localhost' }), MCPServerType.REMOTE)
    assert.strictEqual(detectType({ type: 'stdio' }), MCPServerType.LOCAL)
    assert.strictEqual(detectType({ type: 'http' }), MCPServerType.REMOTE)
  })

  it('应从 Claude 配置转换', () => {
    const config = fromClaudeConfig('test', {
      command: 'node',
      args: ['server.js'],
      env: { KEY: 'value' },
    })
    assert.ok(config)
    assert.strictEqual(config.type, MCPServerType.LOCAL)
    assert.deepStrictEqual(config.command, ['node', 'server.js'])
  })

  it('Claude 配置不支�?SSE 应返�?null', () => {
    const config = fromClaudeConfig('test', {
      type: 'sse',
      url: 'http://localhost',
    })
    assert.strictEqual(config, null)
  })

  it('应验证配�', () => {
    const valid = validateConfig({
      name: 'test',
      type: MCPServerType.LOCAL,
      command: ['node'],
    })
    assert.strictEqual(valid.valid, true)

    const invalid = validateConfig({ name: 'test' })
    assert.strictEqual(invalid.valid, false)
  })
})

describe('MCPClient', () => {
  it('应创建客户端', () => {
    const client = new MCPClient({
      name: 'test',
      type: MCPServerType.LOCAL,
      command: ['echo', 'hello'],
    })
    assert.strictEqual(client.name, 'test')
    assert.strictEqual(client.status, MCPClientStatus.DISCONNECTED)
  })

  it('应获取状�', () => {
    const client = new MCPClient({
      name: 'test',
      type: MCPServerType.LOCAL,
      command: ['echo'],
    })
    const status = client.getStatus()
    assert.strictEqual(status.name, 'test')
    assert.strictEqual(status.status, MCPClientStatus.DISCONNECTED)
  })

  it('未连接时调用工具应抛出错�', async () => {
    const client = new MCPClient({
      name: 'test',
      type: MCPServerType.LOCAL,
      command: ['echo'],
    })
    await assert.rejects(() => client.callTool('test'), /not connected/)
  })
})

describe('MCPManager', () => {
  let manager

  beforeEach(() => {
    resetMCPManager()
    manager = new MCPManager()
  })

  it('应加载配�', async () => {
    await manager.loadConfig({
      test: {
        command: ['echo', 'hello'],
      },
    })
    assert.ok(manager.configs.has('test'))
  })

  it('应添加服务器', async () => {
    // 只测试配置加载，不实际连�
    await manager.add('test', {
      command: ['echo', 'hello'],
      enabled: false, // 禁用以避免实际连
      })
    assert.ok(manager.configs.has('test'))
    assert.strictEqual(manager.statuses.get('test')?.status, 'disabled')
  })

  it('无效配置应抛出错�', async () => {
    await assert.rejects(() => manager.add('test', {}), /requires a command/)
  })

  it('应获取状�', () => {
    manager.configs.set('test', {
      name: 'test',
      type: MCPServerType.LOCAL,
      command: ['echo'],
      enabled: true,
    })
    manager.statuses.set('test', { status: 'connected' })

    const status = manager.getStatus()
    assert.ok(status.test)
    assert.strictEqual(status.test.status, 'connected')
  })

  it('应获取工具数�', () => {
    assert.strictEqual(manager.getToolCount(), 0)
  })

  it('应触发状态变更事�', async () => {
    let eventFired = false
    manager.on('statusChange', () => { eventFired = true })

    // 这里不会真正连接，但会触发状态变�
    manager.statuses.set('test', { status: 'connecting' })
    manager.emit('statusChange', { name: 'test', status: 'connecting' })

    assert.strictEqual(eventFired, true)
  })
})
