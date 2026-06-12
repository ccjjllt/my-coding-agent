// ============================================================
// LSPClient �?LSP 客户�?// 连接�?LSP 服务器，发送请求，接收诊断
// ============================================================

import { spawn } from 'child_process'
import { EventEmitter } from 'events'

/**
 * LSP 客户端状
   * @enum {string}
 */
export const LSPClientStatus = {
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  ERROR: 'error',
}

/**
 * LSP 客户
   * - 连接�?LSP 服务
   * - 发�?JSON-RPC 请求
 * - 接收诊断信息
 */
export class LSPClient extends EventEmitter {
  /**
   * @param {object} server - LSP 服务器定�?   */
  constructor(server) {
    super()
    this.server = server
    this.name = server.name
    this.status = LSPClientStatus.DISCONNECTED
    this.process = null
    this.error = null
    this._requestId = 0
    this._pendingRequests = new Map()
    this._buffer = ''
    this._diagnostics = new Map()
  }

  /**
   * 连接�?LSP 服务
   * @param {object} [options] - 选项
   * @returns {Promise<void>}
   */
  async connect(options = {}) {
    if (this.status === LSPClientStatus.CONNECTED) return
    if (this.status === LSPClientStatus.CONNECTING) return

    this.status = LSPClientStatus.CONNECTING
    this.error = null

    try {
      const [command, ...args] = this.server.command
      const cwd = options.cwd || process.cwd()

      this.process = spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd,
        env: { ...process.env, ...this.server.env },
      })

      this.process.on('error', (err) => {
        this.status = LSPClientStatus.ERROR
        this.error = err.message
        this.emit('error', { name: this.name, error: err })
      })

      this.process.on('exit', (code) => {
        this.status = LSPClientStatus.DISCONNECTED
        this.process = null
        this.emit('disconnected', { name: this.name, code })
      })

      // 处理 stdout 数据
      this.process.stdout.on('data', (data) => {
        this._handleData(data.toString())
      })

      // 处理 stderr 数据
      this.process.stderr.on('data', (data) => {
        // LSP 服务器可能通过 stderr 输出日志
      })

      // 初始化连�
      await this._initialize()

      this.status = LSPClientStatus.CONNECTED
      this.emit('connected', { name: this.name })
    } catch (err) {
      this.status = LSPClientStatus.ERROR
      this.error = err.message
      throw err
    }
  }

  /**
   * 处理接收到的数据
   * @private
   */
  _handleData(data) {
    this._buffer += data

    // 尝试解析 JSON-RPC 消息
    const lines = this._buffer.split('\n')
    this._buffer = lines.pop() || ''

    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const message = JSON.parse(line)
        this._handleMessage(message)
      } catch {
        // 不是有效�?JSON，忽�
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
        reject(new Error(message.error.message || 'LSP request failed'))
      } else {
        resolve(message.result)
      }
    }

    // 处理通知（如诊断�
    if (message.method === 'textDocument/publishDiagnostics') {
      this._handleDiagnostics(message.params)
    }
  }

  /**
   * 处理诊断通知
   * @private
   */
  _handleDiagnostics(params) {
    const uri = params.uri
    const diagnostics = params.diagnostics || []
    this._diagnostics.set(uri, diagnostics)
    this.emit('diagnostics', { uri, diagnostics })
  }

  /**
   * 发�?JSON-RPC 请求
   * @private
   */
  async _request(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this._requestId
      const timeout = 30000

      const timer = setTimeout(() => {
        this._pendingRequests.delete(id)
        reject(new Error(`LSP request timed out: ${method}`))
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

      const request = {
        jsonrpc: '2.0',
        id,
        method,
        params,
      }

      this.process.stdin.write(JSON.stringify(request) + '\n')
    })
  }

  /**
   * 发送通知（无响应
   * @private
   */
  _notify(method, params = {}) {
    const notification = {
      jsonrpc: '2.0',
      method,
      params,
    }
    this.process.stdin.write(JSON.stringify(notification) + '\n')
  }

  /**
   * 初始�?LSP 连接
   * @private
   */
  async _initialize() {
    const result = await this._request('initialize', {
      processId: process.pid,
      capabilities: {
        textDocument: {
          synchronization: {
            didOpen: true,
            didChange: true,
            willSave: false,
            didSave: true,
          },
          completion: {
            completionItem: {
              snippetSupport: true,
            },
          },
          hover: {
            contentFormat: ['markdown', 'plaintext'],
          },
          definition: {
            dynamicRegistration: true,
          },
          references: {
            dynamicRegistration: true,
          },
          diagnostics: {
            dynamicRegistration: true,
          },
        },
      },
      initializationOptions: this.server.initialization || {},
      rootUri: this.cwd || null,
    })

    // 发�?initialized 通知
    this._notify('initialized', {})

    return result
  }

  /**
   * 打开文件
   * @param {string} filePath - 文件路径
   * @param {string} content - 文件内容
   * @param {string} languageId - 语言 ID
   */
  didOpen(filePath, content, languageId) {
    this._notify('textDocument/didOpen', {
      textDocument: {
        uri: `file://${filePath}`,
        languageId,
        version: 1,
        text: content,
      },
    })
  }

  /**
   * 关闭文件
   * @param {string} filePath - 文件路径
   */
  didClose(filePath) {
    this._notify('textDocument/didClose', {
      textDocument: {
        uri: `file://${filePath}`,
      },
    })
  }

  /**
   * 文件内容变更
   * @param {string} filePath - 文件路径
   * @param {string} content - 新内
   * @param {number} version - 版本�?   */
  didChange(filePath, content, version) {
    this._notify('textDocument/didChange', {
      textDocument: {
        uri: `file://${filePath}`,
        version,
      },
      contentChanges: [{ text: content }],
    })
  }

  /**
   * 保存文件
   * @param {string} filePath - 文件路径
   * @param {string} content - 文件内容
   */
  didSave(filePath, content) {
    this._notify('textDocument/didSave', {
      textDocument: {
        uri: `file://${filePath}`,
      },
      text: content,
    })
  }

  /**
   * 获取诊断信息
   * @param {string} filePath - 文件路径
   * @returns {Array} 诊断列表
   */
  getDiagnostics(filePath) {
    return this._diagnostics.get(`file://${filePath}`) || []
  }

  /**
   * 获取所有诊断信
   * @returns {Map} 诊断映射
   */
  getAllDiagnostics() {
    return new Map(this._diagnostics)
  }

  /**
   * 清除诊断信息
   * @param {string} filePath - 文件路径
   */
  clearDiagnostics(filePath) {
    this._diagnostics.delete(`file://${filePath}`)
  }

  /**
   * 获取服务器状
   * @returns {object}
   */
  getStatus() {
    return {
      name: this.name,
      status: this.status,
      error: this.error,
      diagnosticCount: this._diagnostics.size,
    }
  }
}
