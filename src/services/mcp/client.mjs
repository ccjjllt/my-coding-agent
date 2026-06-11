// ============================================================
// MCP 客户端 — Model Context Protocol 实现
// ============================================================

import { join } from 'path'
import { existsSync, readFileSync } from 'fs'

/**
 * MCP 传输类型
 */
export const TRANSPORT_TYPES = ['stdio', 'sse', 'http', 'ws']

/**
 * MCP 服务器配置类型
 *
 * stdio:  { command, args, env }
 * sse:    { url, headers }
 * http:   { url, headers }
 * ws:     { url, headers }
 */

/**
 * MCP 服务器状态
 */
const SERVER_STATES = {
  CONNECTED: 'connected',
  FAILED: 'failed',
  PENDING: 'pending',
  DISABLED: 'disabled',
}

/**
 * MCP 客户端
 */
export class MCPClient {
  /**
   * @param {object} config
   * @param {string} config.name - 服务器名
   * @param {string} config.transport - 传输类型
   * @param {object} config.serverConfig - 服务器配置
   */
  constructor(config) {
    this.name = config.name
    this.transport = config.transport || 'stdio'
    this.serverConfig = config.serverConfig
    this.state = SERVER_STATES.PENDING
    this.tools = []
    this.resources = []
    this.capabilities = {}
    this.instructions = ''
  }

  /**
   * 连接到 MCP 服务器
   * @returns {Promise<void>}
   */
  async connect() {
    try {
      // TODO: 实现实际的传输层连接
      // stdio: spawn 子进程
      // sse: 建立 SSE 连接
      // http: HTTP 请求
      // ws: WebSocket 连接

      this.state = SERVER_STATES.CONNECTED

      // 列出可用工具
      await this.listTools()

      // 列出可用资源
      await this.listResources()
    } catch (err) {
      this.state = SERVER_STATES.FAILED
      throw err
    }
  }

  /**
   * 断开连接
   * @returns {Promise<void>}
   */
  async disconnect() {
    this.state = SERVER_STATES.DISABLED
    this.tools = []
    this.resources = []
  }

  /**
   * 列出可用工具
   * @returns {Promise<Array>}
   */
  async listTools() {
    // 模拟返回空工具列表
    this.tools = []
    return this.tools
  }

  /**
   * 列出可用资源
   * @returns {Promise<Array>}
   */
  async listResources() {
    this.resources = []
    return this.resources
  }

  /**
   * 调用 MCP 工具
   * @param {string} toolName
   * @param {object} input
   * @returns {Promise<object>}
   */
  async callTool(toolName, input) {
    if (this.state !== SERVER_STATES.CONNECTED) {
      throw new Error(`MCP server "${this.name}" is not connected`)
    }

    // TODO: 实现实际的工具调用
    return {
      content: [{ type: 'text', text: `Tool ${toolName} called with ${JSON.stringify(input)}` }],
      isError: false,
    }
  }

  /**
   * 读取资源
   * @param {string} uri
   * @returns {Promise<object>}
   */
  async readResource(uri) {
    if (this.state !== SERVER_STATES.CONNECTED) {
      throw new Error(`MCP server "${this.name}" is not connected`)
    }

    return {
      contents: [{ uri, mimeType: 'text/plain', text: '' }],
    }
  }

  /**
   * 获取状态
   * @returns {object}
   */
  getStatus() {
    return {
      name: this.name,
      state: this.state,
      transport: this.transport,
      toolCount: this.tools.length,
      resourceCount: this.resources.length,
    }
  }
}

/**
 * MCP 服务器配置加载
 * @param {string} cwd
 * @returns {object}
 */
export function loadMCPConfig(cwd) {
  const configPath = join(cwd, '.my-coding-agent', 'mcp.json')
  if (!existsSync(configPath)) return {}

  try {
    return JSON.parse(readFileSync(configPath, 'utf-8'))
  } catch {
    return {}
  }
}

/**
 * 从配置创建 MCP 客户端
 * @param {object} config - MCP 配置
 * @returns {MCPClient[]}
 */
export function createClientsFromConfig(config) {
  const clients = []

  for (const [name, serverConfig] of Object.entries(config)) {
    let transport = 'stdio'
    if (serverConfig.url) {
      transport = serverConfig.url.startsWith('ws') ? 'ws' : 'sse'
    }

    clients.push(new MCPClient({ name, transport, serverConfig }))
  }

  return clients
}
