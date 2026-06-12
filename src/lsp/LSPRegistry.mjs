// ============================================================
// LSPRegistry �?LSP 服务器注册表
// 管理 LSP 服务器注册、查找、按扩展名匹�?// ============================================================

import { EventEmitter } from 'events'
import { extname } from 'path'

/**
 * LSP 服务器定
   * @typedef {Object} LSPServerDef
 * @property {string} name - 服务器名
   * @property {string[]} extensions - 支持的文件扩展名
 * @property {string[]} command - 启动命令
 * @property {Object} [env] - 环境变量
 * @property {Object} [initialization] - 初始化选项
 * @property {boolean} [disabled] - 是否禁用
 * @property {boolean} [global] - 是否全局禁用
 */

/**
 * LSP 服务器注册表
 * - 管理所�?LSP 服务
   * - 按扩展名匹配服务
   * - 支持自定义服务器
 */
export class LSPRegistry extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, LSPServerDef>} 服务器映�?*/
    this.servers = new Map()
    /** @type {boolean} 全局禁用 */
    this.globalDisabled = false
  }

  /**
   * 注册 LSP 服务
   * @param {LSPServerDef} server - 服务器定�?   */
  register(server) {
    if (!server.name) throw new Error('LSP server must have a name')
    if (this.servers.has(server.name)) {
      throw new Error(`LSP server "${server.name}" already registered`)
    }
    this.servers.set(server.name, this._normalize(server))
    this.emit('registered', { name: server.name })
  }

  /**
   * 覆盖或新增 LSP 服务。
   * @param {string} name
   * @param {Partial<LSPServerDef>} config
   */
  upsert(name, config = {}) {
    if (!name) throw new Error('LSP server must have a name')
    const current = this.servers.get(name) || { name, extensions: [], command: [] }
    const next = this._normalize({ ...current, ...config, name })
    this.servers.set(name, next)
    this.emit('registered', { name })
    return next
  }

  /**
   * 应用 mimocode.json 中的 lsp 配置。
   * @param {object|false} config
   */
  applyConfig(config) {
    if (config === false) {
      this.setGlobalDisabled(true)
      return
    }
    if (!config || typeof config !== 'object') return

    for (const [name, value] of Object.entries(config)) {
      if (!value || typeof value !== 'object') continue
      this.upsert(name, value)
    }
  }

  _normalize(server) {
    return {
      disabled: false,
      env: {},
      initialization: {},
      extensions: [],
      command: [],
      ...server,
    }
  }

  /**
   * 批量注册 LSP 服务
   * @param {LSPServerDef[]} servers - 服务器列�?   */
  registerAll(servers) {
    for (const server of servers) {
      this.register(server)
    }
  }

  /**
   * 获取 LSP 服务
   * @param {string} name - 服务器名
   * @returns {LSPServerDef|undefined}
   */
  get(name) {
    return this.servers.get(name)
  }

  /**
   * 检查服务器是否存在
   * @param {string} name - 服务器名
   * @returns {boolean}
   */
  has(name) {
    return this.servers.has(name)
  }

  /**
   * 删除 LSP 服务
   * @param {string} name - 服务器名�?   */
  unregister(name) {
    this.servers.delete(name)
    this.emit('unregistered', { name })
  }

  /**
   * 列出所�?LSP 服务
   * @returns {LSPServerDef[]}
   */
  list() {
    return Array.from(this.servers.values())
  }

  /**
   * 列出所有启用的 LSP 服务
   * @returns {LSPServerDef[]}
   */
  listEnabled() {
    if (this.globalDisabled) return []
    return this.list().filter(s => !s.disabled)
  }

  /**
   * 根据文件扩展名查找匹配的 LSP 服务
   * @param {string} filePath - 文件路径
   * @returns {LSPServerDef[]} 匹配的服务器列表
   */
  findByExtension(filePath) {
    if (this.globalDisabled) return []

    const ext = extname(filePath).toLowerCase()
    return this.listEnabled().filter(s =>
      s.extensions.some(e => e.toLowerCase() === ext)
    )
  }

  /**
   * 根据文件扩展名查找第一个匹配的 LSP 服务
   * @param {string} filePath - 文件路径
   * @returns {LSPServerDef|null} 匹配的服务器
   */
  findFirstByExtension(filePath) {
    const matches = this.findByExtension(filePath)
    return matches.length > 0 ? matches[0] : null
  }

  /**
   * 搜索 LSP 服务
   * @param {string} query - 搜索关键
   * @returns {LSPServerDef[]}
   */
  search(query) {
    const lower = query.toLowerCase()
    return this.list().filter(s =>
      s.name.toLowerCase().includes(lower) ||
      s.extensions.some(e => e.toLowerCase().includes(lower))
    )
  }

  /**
   * 设置全局禁用
   * @param {boolean} disabled - 是否禁用
   */
  setGlobalDisabled(disabled) {
    this.globalDisabled = disabled
    this.emit('globalDisabled', { disabled })
  }

  /**
   * 禁用特定服务
   * @param {string} name - 服务器名
   * @param {boolean} disabled - 是否禁用
   */
  setDisabled(name, disabled) {
    const server = this.servers.get(name)
    if (server) {
      server.disabled = disabled
      this.emit('disabled', { name, disabled })
    }
  }

  /**
   * 获取支持的扩展名列表
   * @returns {string[]}
   */
  getAllExtensions() {
    const extensions = new Set()
    for (const server of this.listEnabled()) {
      for (const ext of server.extensions) {
        extensions.add(ext)
      }
    }
    return Array.from(extensions).sort()
  }

  /**
   * 获取状态摘
   * @returns {object}
   */
  getStatus() {
    return {
      total: this.servers.size,
      enabled: this.listEnabled().length,
      globalDisabled: this.globalDisabled,
      extensions: this.getAllExtensions().length,
    }
  }
}

// 单例
let _instance = null

/**
 * 获取 LSP 注册表单�? */
export function getLSPRegistry() {
  if (!_instance) {
    _instance = new LSPRegistry()
  }
  return _instance
}

/**
 * 重置 LSP 注册表（用于测试�? */
export function resetLSPRegistry() {
  _instance = null
}
