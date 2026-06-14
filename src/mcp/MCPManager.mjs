import { EventEmitter } from 'events'
import { MCPClient, MCPClientStatus } from './MCPClient.mjs'
import { fromConfig, validateConfig } from './MCPConfig.mjs'
import { assertSafeToolName } from '../utils/extensionNames.mjs'

export class MCPManager extends EventEmitter {
  constructor() {
    super()
    this.clients = new Map()
    this.configs = new Map()
    this.statuses = new Map()
  }

  async loadConfig(mcpConfig) {
    return this.loadConfigSync(mcpConfig)
  }

  loadConfigSync(mcpConfig) {
    if (mcpConfig === undefined || mcpConfig === null) return
    if (typeof mcpConfig !== 'object' || Array.isArray(mcpConfig)) {
      throw new Error('MCP config must be an object')
    }

    for (const [name, config] of Object.entries(mcpConfig)) {
      let parsed
      try {
        parsed = fromConfig(name, config)
      } catch (err) {
        throw new Error(`Failed to load MCP config "${name}": ${err.message}`, { cause: err })
      }

      const validation = validateConfig(parsed)
      if (!validation.valid) {
        throw new Error(`Invalid MCP config "${name}": ${validation.errors.join(', ')}`)
      }

      this.configs.set(name, parsed)
    }
  }

  async add(name, config) {
    const mcpConfig = fromConfig(name, config)

    const validation = validateConfig(mcpConfig)
    if (!validation.valid) {
      throw new Error(`Invalid MCP config: ${validation.errors.join(', ')}`)
    }

    this.configs.set(name, mcpConfig)
    await this.connect(name)
  }

  async connect(name) {
    const config = this.configs.get(name)
    if (!config) {
      throw new Error(`MCP server "${name}" not found`)
    }

    if (config.enabled === false) {
      this.statuses.set(name, { status: 'disabled' })
      return
    }

    await this.disconnect(name)

    const client = new MCPClient(config)
    this.clients.set(name, client)

    this.statuses.set(name, { status: 'connecting' })
    this.emit('statusChange', { name, status: 'connecting' })

    try {
      await client.connect()
      this.statuses.set(name, { status: 'connected' })
      this.emit('statusChange', { name, status: 'connected' })
      this.emit('connected', { name, tools: client.getTools() })
    } catch (err) {
      this.statuses.set(name, { status: 'error', error: err.message })
      this.emit('statusChange', { name, status: 'error', error: err.message })
      if (this.listenerCount('error') > 0) {
        this.emit('error', { name, error: err })
      }
    }
  }

  async disconnect(name) {
    const client = this.clients.get(name)
    if (client) {
      await client.disconnect()
      this.clients.delete(name)
    }
    this.statuses.set(name, { status: 'disconnected' })
    this.emit('statusChange', { name, status: 'disconnected' })
  }

  async disconnectAll() {
    for (const [name] of this.clients) {
      await this.disconnect(name)
    }
  }

  getAllTools() {
    const tools = []

    for (const [name, client] of this.clients) {
      if (client.status !== MCPClientStatus.CONNECTED) continue

      const mcpTools = client.getTools()
      for (const tool of mcpTools) {
        tools.push(this._convertTool(name, tool))
      }
    }

    return tools
  }

  async callTool(serverName, toolName, args) {
    const client = this.clients.get(serverName)
    if (!client) {
      throw new Error(`MCP server "${serverName}" not found`)
    }

    if (client.status !== MCPClientStatus.CONNECTED) {
      throw new Error(`MCP server "${serverName}" is not connected`)
    }

    return client.callTool(toolName, args)
  }

  _convertTool(serverName, mcpTool) {
    assertSafeToolName(serverName, 'MCP server name')
    assertSafeToolName(mcpTool?.name, 'MCP tool name')
    const fullName = `mcp__${serverName}__${mcpTool.name}`

    return {
      name: fullName,
      description: mcpTool.description || '',
      inputSchema: mcpTool.inputSchema || { type: 'object', properties: {} },
      category: 'mcp',
      searchHint: `mcp ${serverName} ${mcpTool.name}`,
      isMcp: true,
      mcpInfo: {
        serverName,
        toolName: mcpTool.name,
      },
      isReadOnly: () => Boolean(mcpTool.annotations?.readOnlyHint),
      isDestructive: () => Boolean(mcpTool.annotations?.destructiveHint),
      isConcurrencySafe: () => Boolean(mcpTool.annotations?.readOnlyHint),
      isEnabled: () => true,
      call: async (input) => this.callTool(serverName, mcpTool.name, input),
      renderToolUseMessage: (input) => `[MCP] ${mcpTool.name}(${JSON.stringify(input).slice(0, 40)})`,
    }
  }

  getStatus() {
    const result = {}
    for (const [name, config] of this.configs) {
      const status = this.statuses.get(name) || { status: 'unknown' }
      const client = this.clients.get(name)
      result[name] = {
        ...status,
        type: config.type,
        toolCount: client?.getTools().length || 0,
      }
    }
    return result
  }

  getServerStatus(name) {
    const config = this.configs.get(name)
    const status = this.statuses.get(name) || { status: 'unknown' }
    const client = this.clients.get(name)
    return {
      ...status,
      type: config?.type,
      toolCount: client?.getTools().length || 0,
    }
  }

  getToolCount() {
    let count = 0
    for (const client of this.clients.values()) {
      if (client.status === MCPClientStatus.CONNECTED) {
        count += client.getTools().length
      }
    }
    return count
  }
}

let _instance = null

export function getMCPManager() {
  if (!_instance) {
    _instance = new MCPManager()
  }
  return _instance
}

export function resetMCPManager() {
  _instance = null
}
