// ============================================================
// MCPManager �?MCP 管理�?// 生命周期管理、工具转换、状态跟�?// ============================================================

import { EventEmitter } from 'events'
import { MCPClient, MCPClientStatus } from './MCPClient.mjs'
import { fromConfig, validateConfig } from './MCPConfig.mjs'

/**
 * MCP 管理
   * - 管理多个 MCP 服务器连
   * - 转换 MCP 工具为内部格
   * - 跟踪服务器状�? */
export class MCPManager extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, MCPClient>} 客户端映�?*/
    this.clients = new Map()
    /** @type {Map<string, object>} 服务器配�?*/
    this.configs = new Map()
    /** @type {Map<string, object>} 服务器状�?*/
    this.statuses = new Map()
  }

  /**
   * 从配置加�?MCP 服务
   * @param {object} mcpConfig - MCP 配置对象
   */
  async loadConfig(mcpConfig) {
    if (!mcpConfig || typeof mcpConfig !== 'object') return

    for (const [name, config] of Object.entries(mcpConfig)) {
      try {
        const mcpConfig = fromConfig(name, config)
        this.configs.set(name, mcpConfig)
      } catch (err) {
        console.warn(`Failed to load MCP config "${name}": ${err.message}`)
      }
    }
  }

  /**
   * 添加 MCP 服务
   * @param {string} name - 服务器名
   * @param {object} config - 服务器配
   * @returns {Promise<void>}
   */
  async add(name, config) {
    const mcpConfig = fromConfig(name, config)

    const validation = validateConfig(mcpConfig)
    if (!validation.valid) {
      throw new Error(`Invalid MCP config: ${validation.errors.join(', ')}`)
    }

    this.configs.set(name, mcpConfig)
    await this.connect(name)
  }

  /**
   * 连接�?MCP 服务
   * @param {string} name - 服务器名
   * @returns {Promise<void>}
   */
  async connect(name) {
    const config = this.configs.get(name)
    if (!config) {
      throw new Error(`MCP server "${name}" not found`)
    }

    if (config.enabled === false) {
      this.statuses.set(name, { status: 'disabled' })
      return
    }

    // 断开现有连接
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

  /**
   * 断开 MCP 服务
   * @param {string} name - 服务器名
   * @returns {Promise<void>}
   */
  async disconnect(name) {
    const client = this.clients.get(name)
    if (client) {
      await client.disconnect()
      this.clients.delete(name)
    }
    this.statuses.set(name, { status: 'disconnected' })
    this.emit('statusChange', { name, status: 'disconnected' })
  }

  /**
   * 断开所有服务器
   * @returns {Promise<void>}
   */
  async disconnectAll() {
    for (const [name] of this.clients) {
      await this.disconnect(name)
    }
  }

  /**
   * 获取所�?MCP 工具（转换为内部格式
   * @returns {Array} 工具列表
   */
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

  /**
   * 调用 MCP 工具
   * @param {string} serverName - 服务器名
   * @param {string} toolName - 工具名称
   * @param {object} args - 工具参数
   * @returns {Promise<object>} 执行结果
   */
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

  /**
   * 转换 MCP 工具为内部格
   * @private
   * @param {string} serverName - 服务器名
   * @param {object} mcpTool - MCP 工具定义
   * @returns {object} 内部工具格式
   */
  _convertTool(serverName, mcpTool) {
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
      call: async (input) => {
        return this.callTool(serverName, mcpTool.name, input)
      },
      renderToolUseMessage: (input) => `[MCP] ${mcpTool.name}(${JSON.stringify(input).slice(0, 40)})`,
    }
  }

  /**
   * 获取所有服务器状
   * @returns {object} 状态映�?   */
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

  /**
   * 获取单个服务器状
   * @param {string} name - 服务器名
   * @returns {object|undefined}
   */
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

  /**
   * 获取工具数量
   * @returns {number}
   */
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

// 单例
let _instance = null

/**
 * 获取 MCP 管理器单�? */
export function getMCPManager() {
  if (!_instance) {
    _instance = new MCPManager()
  }
  return _instance
}

/**
 * 重置 MCP 管理器（用于测试�? */
export function resetMCPManager() {
  _instance = null
}
