// ============================================================
// TUI Config — TUI 配置管理
// ============================================================

import { readFile, mkdir } from 'fs/promises'
import { join, dirname } from 'path'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

/**
 * 默认 TUI 配置
 */
const DEFAULT_CONFIG = {
  theme: 'default',
  fontSize: 14,
  fontFamily: 'monospace',
  showLineNumbers: true,
  wordWrap: true,
  autoSave: true,
  maxHistory: 100,
  keybindings: {},
}

/**
 * TUI 配置管理器
 */
export class TUIConfig {
  constructor(options = {}) {
    this.config = { ...DEFAULT_CONFIG }
    this.configPath = options.configPath || null
    this._loadFailed = null
  }

  /**
   * 加载配置
   */
  async load(configPath) {
    this.configPath = configPath || this.configPath
    if (!this.configPath) return this.config

    let content
    try {
      content = await readFile(this.configPath, 'utf-8')
    } catch (err) {
      if (err.code === 'ENOENT') {
        this._loadFailed = null
        return this.config
      }
      this._loadFailed = err
      throw err
    }
    let loaded
    try {
      loaded = JSON.parse(content)
    } catch (err) {
      this._loadFailed = new Error(`Failed to parse TUI config at ${this.configPath}: ${err.message}`)
      throw this._loadFailed
    }
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
      this._loadFailed = new Error(`TUI config must be an object: ${this.configPath}`)
      throw this._loadFailed
    }
    this.config = { ...DEFAULT_CONFIG, ...loaded }
    this._loadFailed = null

    return this.config
  }

  /**
   * 保存配置
   */
  async save(configPath) {
    const path = configPath || this.configPath
    if (!path) return
    if (this._loadFailed && path === this.configPath) {
      throw new Error(`Refusing to overwrite TUI config after failed load at ${path}: ${this._loadFailed.message}`)
    }

    await mkdir(dirname(path), { recursive: true })
    await atomicWriteFile(path, JSON.stringify(this.config, null, 2), 'utf-8')
  }

  /**
   * 获取配置项
   */
  get(key, defaultValue = undefined) {
    const v = key.split('.').reduce((obj, k) => (obj == null ? obj : obj[k]), this.config)
    return v === undefined ? defaultValue : v
  }

  /**
   * Compute scroll amount from configured speed (1=slow, 2=medium, 3=fast)
   * and a base count (e.g. terminal rows). Returns max(1, baseCount * speed/10).
   */
  getScrollAmount(speed = 1, baseCount = 100) {
    const s = Math.max(1, Number(speed) || 1)
    const b = Math.max(1, Number(baseCount) || 100)
    let mult = 1
    if (b < 50) mult = 3
    else if (b < 100) mult = 2
    else mult = 1
    return Math.max(1, s * mult)
  }

  /**
   * 设置配置项
   */
  set(key, value) {
    const keys = key.split('.')
    let obj = this.config
    for (let i = 0; i < keys.length - 1; i++) {
      if (!obj[keys[i]] || typeof obj[keys[i]] !== 'object') obj[keys[i]] = {}
      obj = obj[keys[i]]
    }
    obj[keys[keys.length - 1]] = value
    return this
  }

  /**
   * 获取完整配置
   */
  getAll() {
    return { ...this.config }
  }

  /**
   * 重置为默认配置
   */
  reset() {
    this.config = { ...DEFAULT_CONFIG }
    this._loadFailed = null
    return this
  }
}
