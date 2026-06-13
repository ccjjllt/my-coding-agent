import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

import { MCPClient as RuntimeMCPClient, MCPClientStatus } from '../../mcp/MCPClient.mjs'
import { MCPServerType } from '../../mcp/MCPConfig.mjs'

export const TRANSPORT_TYPES = ['stdio', 'sse', 'http', 'ws']

const SERVER_STATES = {
  CONNECTED: 'connected',
  FAILED: 'failed',
  PENDING: 'pending',
  DISABLED: 'disabled',
}

export class MCPClient {
  constructor(config) {
    this.name = config.name
    this.transport = config.transport || 'stdio'
    this.serverConfig = config.serverConfig || {}
    this.state = SERVER_STATES.PENDING
    this.tools = []
    this.resources = []
    this.capabilities = {}
    this.instructions = ''
    this._client = null
  }

  async connect() {
    try {
      if (this.transport !== 'stdio') {
        throw new Error(`MCP transport "${this.transport}" is not supported by the compatibility client`)
      }

      const command = normalizeCommand(this.name, this.serverConfig)
      this._client = new RuntimeMCPClient({
        name: this.name,
        type: MCPServerType.LOCAL,
        command,
        environment: this.serverConfig.environment || this.serverConfig.env || {},
        timeout: this.serverConfig.timeout,
      })
      await this._client.connect()
      this.state = SERVER_STATES.CONNECTED
      this.tools = this._client.getTools()
      this.resources = this._client.getResources()
    } catch (err) {
      this.state = SERVER_STATES.FAILED
      throw err
    }
  }

  async disconnect() {
    await this._client?.disconnect()
    this._client = null
    this.state = SERVER_STATES.DISABLED
    this.tools = []
    this.resources = []
  }

  async listTools() {
    this.tools = this._client?.getTools() || []
    return this.tools
  }

  async listResources() {
    this.resources = this._client?.getResources() || []
    return this.resources
  }

  async callTool(toolName, input) {
    if (this.state !== SERVER_STATES.CONNECTED || !this._client) {
      throw new Error(`MCP server "${this.name}" is not connected`)
    }
    return this._client.callTool(toolName, input)
  }

  async readResource(uri) {
    throw new Error(`MCP resource reads are not supported by the compatibility client: ${uri}`)
  }

  getStatus() {
    return {
      name: this.name,
      state: this.state,
      transport: this.transport,
      toolCount: this.tools.length,
      resourceCount: this.resources.length,
      runtimeStatus: this._client?.status || MCPClientStatus.DISCONNECTED,
    }
  }
}

function normalizeCommand(name, serverConfig = {}) {
  const { command, args = [] } = serverConfig
  if (Array.isArray(command)) return command
  if (typeof command === 'string') return [command, ...(Array.isArray(args) ? args : [])]
  throw new Error(`Local MCP server "${name}" requires a command`)
}

export function loadMCPConfig(cwd) {
  const configPath = join(cwd, '.chovy-code', 'mcp.json')
  if (!existsSync(configPath)) return {}

  const raw = readFileSync(configPath, 'utf-8')
  let config
  try {
    config = JSON.parse(raw)
  } catch (err) {
    throw new Error(`Invalid MCP config JSON at ${configPath}: ${err.message}`)
  }

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`Invalid MCP config at ${configPath}: expected an object of server definitions`)
  }

  return config
}

export function createClientsFromConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('MCP config must be an object of server definitions')
  }

  const clients = []
  for (const [name, serverConfig] of Object.entries(config)) {
    if (!serverConfig || typeof serverConfig !== 'object' || Array.isArray(serverConfig)) {
      throw new Error(`MCP server "${name}" config must be an object`)
    }
    let transport = 'stdio'
    if (serverConfig.url) transport = serverConfig.url.startsWith('ws') ? 'ws' : 'sse'
    clients.push(new MCPClient({ name, transport, serverConfig }))
  }
  return clients
}
