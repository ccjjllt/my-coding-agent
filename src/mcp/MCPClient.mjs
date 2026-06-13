// ============================================================
// MCPClient �?MCP 客户�?// 连接�?MCP 服务器，列出/调用工具
// ============================================================

import { spawn } from 'child_process'
import { MCPServerType } from './MCPConfig.mjs'

export const MAX_MCP_STDOUT_BUFFER_BYTES = 1024 * 1024
export const MAX_MCP_REQUEST_BYTES = 1024 * 1024

/**
 * MCP 客户端状
   * @enum {string}
 */
export const MCPClientStatus = {
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  ERROR: 'error',
}

/**
 * MCP 客户
   * - 连接到本�?(stdio) 或远�?(HTTP) MCP 服务
   * - 列出可用工具
 * - 调用工具
 */
export class MCPClient {
  /**
   * @param {object} config - MCP 配置
   */
  constructor(config) {
    this.config = config
    this.name = config.name
    this.status = MCPClientStatus.DISCONNECTED
    this.process = null
    this.tools = []
    this.resources = []
    this.prompts = []
    this.error = null
    this._requestId = 0
    this._pendingRequests = new Map()
    this._buffer = ''
  }

  /**
   * 连接�?MCP 服务
   * @returns {Promise<void>}
   */
  async connect() {
    if (this.status === MCPClientStatus.CONNECTED) return
    if (this.status === MCPClientStatus.CONNECTING) return

    this.status = MCPClientStatus.CONNECTING
    this.error = null

    try {
      if (this.config.type === MCPServerType.LOCAL) {
        await this._connectLocal()
      } else {
        await this._connectRemote()
      }

      // 初始化连�
      await this._initialize()

      // 列出工具
      await this._listTools()

      this.status = MCPClientStatus.CONNECTED
    } catch (err) {
      this.status = MCPClientStatus.ERROR
      this.error = err.message
      throw err
    }
  }

  /**
   * 连接本地服务�?(stdio)
   * @private
   */
  async _connectLocal() {
    const [command, ...args] = this.config.command

    this.process = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        ...this.config.environment,
      },
    })

    this.process.on('error', (err) => {
      this.status = MCPClientStatus.ERROR
      this.error = err.message
      this._failPendingRequests(err)
    })

    this.process.on('exit', (code) => {
      this.status = MCPClientStatus.DISCONNECTED
      this.process = null
      this._failPendingRequests(new Error(`MCP server exited with code ${code}`))
    })

    // 处理 stdout 数据
    this.process.stdout.on('data', (data) => {
      this._handleData(data.toString())
    })

    // 处理 stderr 数据
    this.process.stderr.on('data', (data) => {
      // MCP 服务器可能通过 stderr 输出日志
    })

    await new Promise((resolve, reject) => {
      const cleanup = () => {
        this.process?.off('spawn', onSpawn)
        this.process?.off('error', onError)
        this.process?.off('exit', onExit)
      }
      const onSpawn = () => {
        cleanup()
        resolve()
      }
      const onError = (err) => {
        cleanup()
        reject(err)
      }
      const onExit = (code) => {
        cleanup()
        reject(new Error(`MCP server exited before initialization with code ${code}`))
      }

      this.process.once('spawn', onSpawn)
      this.process.once('error', onError)
      this.process.once('exit', onExit)
    })
  }

  /**
   * 连接远程服务�?(HTTP)
   * @private
   */
  async _connectRemote() {
    // 简化的 HTTP 连接实现
    // 实际实现需要使�?MCP SDK �?StreamableHTTPClientTransport
    throw new Error('Remote MCP server connection is not supported; configure a local stdio MCP server instead')
  }

  /**
   * 处理接收到的数据
   * @private
   */
  _handleData(data) {
    this._buffer += data
    if (Buffer.byteLength(this._buffer, 'utf-8') > MAX_MCP_STDOUT_BUFFER_BYTES) {
      const err = new Error(`MCP stdout buffer exceeded ${MAX_MCP_STDOUT_BUFFER_BYTES} bytes`)
      this.status = MCPClientStatus.ERROR
      this.error = err.message
      this.process?.kill()
      this._buffer = ''
      this._failPendingRequests(err)
      return
    }

    // 尝试解析 JSON-RPC 消息
    const lines = this._buffer.split('\n')
    this._buffer = lines.pop() || ''

    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const message = JSON.parse(line)
        this._handleMessage(message)
      } catch {
        // 不是有效�?JSON，忽
        }
    }
  }

  /**
   * 处理 JSON-RPC 消息
   * @private
   */
  _handleMessage(message) {
    // 处理响应
    if (message.id !== undefined && this._pendingRequests.has(message.id)) {
      const { resolve, reject } = this._pendingRequests.get(message.id)
      this._pendingRequests.delete(message.id)

      if (message.error) {
        reject(new Error(message.error.message || 'MCP request failed'))
      } else {
        resolve(message.result)
      }
    }
  }

  /**
   * 发�?JSON-RPC 请求
   * @private
   */
  async _request(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.process?.stdin?.writable) {
        reject(new Error(`MCP client "${this.name}" is not connected`))
        return
      }

      const id = ++this._requestId
      const timeout = this.config.timeout || 30000

      // 设置超时
      const timer = setTimeout(() => {
        this._pendingRequests.delete(id)
        reject(new Error(`MCP request timed out: ${method}`))
      }, timeout)

      this._pendingRequests.set(id, {
        resolve: (result) => {
          clearTimeout(timer)
          resolve(result)
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })

      // 发送请�
      const request = {
        jsonrpc: '2.0',
        id,
        method,
        params,
      }

      const payload = JSON.stringify(request) + '\n'
      if (Buffer.byteLength(payload, 'utf-8') > MAX_MCP_REQUEST_BYTES) {
        clearTimeout(timer)
        this._pendingRequests.delete(id)
        reject(new Error(`MCP request exceeded ${MAX_MCP_REQUEST_BYTES} bytes: ${method}`))
        return
      }

      this.process.stdin.write(payload, (err) => {
        if (!err) return
        clearTimeout(timer)
        this._pendingRequests.delete(id)
        reject(err)
      })
    })
  }

  _failPendingRequests(err) {
    for (const { reject } of this._pendingRequests.values()) {
      reject(err)
    }
    this._pendingRequests.clear()
  }

  /**
   * 初始�?MCP 连接
   * @private
   */
  async _initialize() {
    const result = await this._request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: {
        name: 'chovy-code',
        version: '1.0.0',
      },
    })

    // 发�?initialized 通知
    this.process.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    }) + '\n')

    return result
  }

  /**
   * 列出可用工具
   * @private
   */
  async _listTools() {
    try {
      const result = await this._request('tools/list')
      this.tools = result?.tools || []
    } catch {
      this.tools = []
    }
  }

  /**
   * 调用工具
   * @param {string} name - 工具名称
   * @param {object} args - 工具参数
   * @returns {Promise<object>} 工具执行结果
   */
  async callTool(name, args = {}) {
    if (this.status !== MCPClientStatus.CONNECTED) {
      throw new Error(`MCP client "${this.name}" is not connected`)
    }

    const result = await this._request('tools/call', {
      name,
      arguments: args,
    })

    return result
  }

  /**
   * 获取工具列表
   * @returns {Array} 工具列表
   */
  getTools() {
    return this.tools
  }

  /**
   * 获取资源列表
   * @returns {Array} 资源列表
   */
  getResources() {
    return this.resources
  }

  /**
   * 获取提示列表
   * @returns {Array} 提示列表
   */
  getPrompts() {
    return this.prompts
  }

  /**
   * 断开连接
   * @returns {Promise<void>}
   */
  async disconnect() {
    if (this.process) {
      this.process.kill()
      this.process = null
    }
    this._failPendingRequests(new Error(`MCP client "${this.name}" disconnected`))
    this.status = MCPClientStatus.DISCONNECTED
    this.tools = []
    this.resources = []
    this.prompts = []
  }

  /**
   * 获取状
   * @returns {object} 状态信�?   */
  getStatus() {
    return {
      name: this.name,
      type: this.config.type,
      status: this.status,
      error: this.error,
      toolCount: this.tools.length,
    }
  }
}
