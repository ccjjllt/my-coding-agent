// ============================================================
// FormatterRegistry �?格式化工具注册表
// 管理格式化工具注册、查找、按扩展名匹�?// ============================================================

import { EventEmitter } from 'events'
import { extname } from 'path'

/**
 * 格式化工具定
   * @typedef {Object} FormatterDef
 * @property {string} name - 工具名称
 * @property {string[]} extensions - 支持的文件扩展名
 * @property {string[]} command - 执行命令
 * @property {Object} [environment] - 环境变量
 * @property {boolean} [disabled] - 是否禁用
 * @property {string} [configFile] - 配置文件路径
 */

/**
 * 格式化工具注册表
 * - 管理所有格式化工具
 * - 按扩展名匹配工具
 * - 支持自定义工�? */
export class FormatterRegistry extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, FormatterDef>} 工具映射 */
    this.formatters = new Map()
    /** @type {boolean} 全局禁用 */
    this.globalDisabled = false
  }

  /**
   * 注册格式化工
   * @param {FormatterDef} formatter - 工具定义
   */
  register(formatter) {
    if (!formatter.name) throw new Error('Formatter must have a name')
    if (this.formatters.has(formatter.name)) {
      throw new Error(`Formatter "${formatter.name}" already registered`)
    }
    this.formatters.set(formatter.name, this._normalize(formatter))
    this.emit('registered', { name: formatter.name })
  }

  /**
   * 覆盖或新增格式化工具。
   * @param {string} name
   * @param {Partial<FormatterDef>} config
   */
  upsert(name, config = {}) {
    if (!name) throw new Error('Formatter must have a name')
    const current = this.formatters.get(name) || { name, extensions: [], command: [] }
    const next = this._normalize({ ...current, ...config, name })
    this.formatters.set(name, next)
    this.emit('registered', { name })
    return next
  }

  /**
   * 应用 mimocode.json 中的 formatter 配置。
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

  _normalize(formatter) {
    return {
      disabled: false,
      environment: {},
      extensions: [],
      command: [],
      ...formatter,
    }
  }

  /**
   * 批量注册格式化工
   * @param {FormatterDef[]} formatters - 工具列表
   */
  registerAll(formatters) {
    for (const formatter of formatters) {
      this.register(formatter)
    }
  }

  /**
   * 获取格式化工
   * @param {string} name - 工具名称
   * @returns {FormatterDef|undefined}
   */
  get(name) {
    return this.formatters.get(name)
  }

  /**
   * 检查工具是否存
   * @param {string} name - 工具名称
   * @returns {boolean}
   */
  has(name) {
    return this.formatters.has(name)
  }

  /**
   * 删除格式化工
   * @param {string} name - 工具名称
   */
  unregister(name) {
    this.formatters.delete(name)
    this.emit('unregistered', { name })
  }

  /**
   * 列出所有格式化工具
   * @returns {FormatterDef[]}
   */
  list() {
    return Array.from(this.formatters.values())
  }

  /**
   * 列出所有启用的格式化工
   * @returns {FormatterDef[]}
   */
  listEnabled() {
    if (this.globalDisabled) return []
    return this.list().filter(f => !f.disabled)
  }

  /**
   * 根据文件扩展名查找匹配的格式化工
   * @param {string} filePath - 文件路径
   * @returns {FormatterDef[]} 匹配的工具列�?   */
  findByExtension(filePath) {
    if (this.globalDisabled) return []

    const ext = extname(filePath).toLowerCase()
    return this.listEnabled().filter(f =>
      f.extensions.some(e => e.toLowerCase() === ext)
    )
  }

  /**
   * 根据文件扩展名查找第一个匹配的格式化工
   * @param {string} filePath - 文件路径
   * @returns {FormatterDef|null} 匹配的工�?   */
  findFirstByExtension(filePath) {
    const matches = this.findByExtension(filePath)
    return matches.length > 0 ? matches[0] : null
  }

  /**
   * 搜索格式化工
   * @param {string} query - 搜索关键
   * @returns {FormatterDef[]}
   */
  search(query) {
    const lower = query.toLowerCase()
    return this.list().filter(f =>
      f.name.toLowerCase().includes(lower) ||
      f.extensions.some(e => e.toLowerCase().includes(lower))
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
   * 禁用特定工具
   * @param {string} name - 工具名称
   * @param {boolean} disabled - 是否禁用
   */
  setDisabled(name, disabled) {
    const formatter = this.formatters.get(name)
    if (formatter) {
      formatter.disabled = disabled
      this.emit('disabled', { name, disabled })
    }
  }

  /**
   * 获取支持的扩展名列表
   * @returns {string[]}
   */
  getAllExtensions() {
    const extensions = new Set()
    for (const formatter of this.listEnabled()) {
      for (const ext of formatter.extensions) {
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
      total: this.formatters.size,
      enabled: this.listEnabled().length,
      globalDisabled: this.globalDisabled,
      extensions: this.getAllExtensions().length,
    }
  }
}

// 单例
let _instance = null

/**
 * 获取格式化工具注册表单例
 */
export function getFormatterRegistry() {
  if (!_instance) {
    _instance = new FormatterRegistry()
  }
  return _instance
}

/**
 * 重置格式化工具注册表（用于测试）
 */
export function resetFormatterRegistry() {
  _instance = null
}
