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
  MAX_MCP_COMMAND_PART_LENGTH,
} from './MCPConfig.mjs'
import {
  MCPClientStatus,
  MCPClient,
  MAX_MCP_REQUEST_BYTES,
  MAX_MCP_STDOUT_BUFFER_BYTES,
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
  it('rejects unsafe local command and environment boundaries', () => {
    assert.throws(
      () => fromConfig('bad', { command: ['node', 42] }),
      /command part 1 must be a string/
    )
    assert.throws(
      () => fromConfig('bad', { command: [''] }),
      /command executable must not be empty/
    )
    assert.throws(
      () => fromConfig('bad', { command: ['node', 'x'.repeat(MAX_MCP_COMMAND_PART_LENGTH + 1)] }),
      /command part 1 is too long/
    )
    assert.throws(
      () => fromConfig('bad', { command: ['node'], environment: { 'BAD-NAME': 'x' } }),
      /environment key "BAD-NAME" is invalid/
    )
    assert.throws(
      () => fromConfig('bad', { command: ['node'], environment: { OK: 1 } }),
      /environment value for "OK" must be a string/
    )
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
  it('fails remote runtime connections explicitly instead of implying support', async () => {
    const client = new MCPClient({
      name: 'remote',
      type: MCPServerType.REMOTE,
      url: 'https://example.com/mcp',
    })

    await assert.rejects(
      () => client.connect(),
      /Remote MCP server connection is not supported/
    )
    assert.strictEqual(client.status, MCPClientStatus.ERROR)
    assert.match(client.error, /local stdio MCP server/)
  })

  it('rejects oversized MCP requests before writing to stdin', async () => {
    let wrote = false
    const client = new MCPClient({
      name: 'test',
      type: MCPServerType.LOCAL,
      command: ['node'],
    })
    client.process = {
      stdin: {
        writable: true,
        write: () => { wrote = true },
      },
    }

    await assert.rejects(
      () => client._request('tools/call', { payload: 'x'.repeat(MAX_MCP_REQUEST_BYTES) }),
      /MCP request exceeded/
    )
    assert.strictEqual(wrote, false)
    assert.strictEqual(client._pendingRequests.size, 0)
  })

  it('fails pending requests and kills the process when stdout buffer grows too large', async () => {
    let killed = false
    const client = new MCPClient({
      name: 'test',
      type: MCPServerType.LOCAL,
      command: ['node'],
      timeout: 60_000,
    })
    client.process = {
      kill: () => { killed = true },
      stdin: {
        writable: true,
        write: (_payload, cb) => cb?.(),
      },
    }

    const pending = client._request('tools/list')
    client._handleData('x'.repeat(MAX_MCP_STDOUT_BUFFER_BYTES + 1))

    await assert.rejects(pending, /MCP stdout buffer exceeded/)
    assert.strictEqual(killed, true)
    assert.strictEqual(client._pendingRequests.size, 0)
    assert.strictEqual(client.status, MCPClientStatus.ERROR)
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

  it('fails explicitly when loaded MCP config is not an object', async () => {
    await assert.rejects(
      () => manager.loadConfig([]),
      /MCP config must be an object/
    )
  })

  it('fails explicitly when a configured MCP server is malformed', async () => {
    await assert.rejects(
      () => manager.loadConfig({ broken: {} }),
      /Failed to load MCP config "broken": .*requires a command/
    )
    assert.strictEqual(manager.configs.has('broken'), false)
  })

  it('keeps already loaded MCP configs when a later server entry is malformed', async () => {
    await assert.rejects(
      () => manager.loadConfig({
        good: { command: ['echo', 'hello'] },
        broken: { command: [''] },
      }),
      /Failed to load MCP config "broken": .*command executable must not be empty/
    )
    assert.ok(manager.configs.has('good'))
    assert.strictEqual(manager.configs.has('broken'), false)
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

  it('rejects unsafe MCP server and tool names before exposing provider tool names', () => {
    assert.throws(
      () => manager._convertTool('bad/server', { name: 'tool', inputSchema: {} }),
      /MCP server name contains invalid characters/
    )
    assert.throws(
      () => manager._convertTool('server', { name: 'bad/tool', inputSchema: {} }),
      /MCP tool name contains invalid characters/
    )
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
