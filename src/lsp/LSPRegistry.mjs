// ============================================================
// LSPRegistry 锟?LSP 鏈嶅姟鍣ㄦ敞鍐岃〃
// 绠＄悊 LSP 鏈嶅姟鍣ㄦ敞鍐屻€佹煡鎵俱€佹寜鎵╁睍鍚嶅尮锟?// ============================================================

import { EventEmitter } from 'events'
import { extname } from 'path'

/**
 * LSP 鏈嶅姟鍣ㄥ畾
   * @typedef {Object} LSPServerDef
 * @property {string} name - 鏈嶅姟鍣ㄥ悕
   * @property {string[]} extensions - 鏀寔鐨勬枃浠舵墿灞曞悕
 * @property {string[]} command - 鍚姩鍛戒护
 * @property {Object} [env] - 鐜鍙橀噺
 * @property {Object} [initialization] - 鍒濆鍖栭€夐」
 * @property {boolean} [disabled] - 鏄惁绂佺敤
 * @property {boolean} [global] - 鏄惁鍏ㄥ眬绂佺敤
 */

/**
 * LSP 鏈嶅姟鍣ㄦ敞鍐岃〃
 * - 绠＄悊鎵€锟?LSP 鏈嶅姟
   * - 鎸夋墿灞曞悕鍖归厤鏈嶅姟
   * - 鏀寔鑷畾涔夋湇鍔″櫒
 */
export class LSPRegistry extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, LSPServerDef>} 鏈嶅姟鍣ㄦ槧锟?*/
    this.servers = new Map()
    /** @type {boolean} 鍏ㄥ眬绂佺敤 */
    this.globalDisabled = false
  }

  /**
   * 娉ㄥ唽 LSP 鏈嶅姟
   * @param {LSPServerDef} server - 鏈嶅姟鍣ㄥ畾锟?   */
  register(server) {
    if (!server.name) throw new Error('LSP server must have a name')
    if (this.servers.has(server.name)) {
      throw new Error(`LSP server "${server.name}" already registered`)
    }
    this.servers.set(server.name, this._normalize(server))
    this.emit('registered', { name: server.name })
  }

  /**
   * 瑕嗙洊鎴栨柊澧?LSP 鏈嶅姟銆?   * @param {string} name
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
   * 搴旂敤 chovy.json 涓殑 lsp 閰嶇疆銆?   * @param {object|false} config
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
   * 鎵归噺娉ㄥ唽 LSP 鏈嶅姟
   * @param {LSPServerDef[]} servers - 鏈嶅姟鍣ㄥ垪锟?   */
  registerAll(servers) {
    for (const server of servers) {
      this.register(server)
    }
  }

  /**
   * 鑾峰彇 LSP 鏈嶅姟
   * @param {string} name - 鏈嶅姟鍣ㄥ悕
   * @returns {LSPServerDef|undefined}
   */
  get(name) {
    return this.servers.get(name)
  }

  /**
   * 妫€鏌ユ湇鍔″櫒鏄惁瀛樺湪
   * @param {string} name - 鏈嶅姟鍣ㄥ悕
   * @returns {boolean}
   */
  has(name) {
    return this.servers.has(name)
  }

  /**
   * 鍒犻櫎 LSP 鏈嶅姟
   * @param {string} name - 鏈嶅姟鍣ㄥ悕锟?   */
  unregister(name) {
    this.servers.delete(name)
    this.emit('unregistered', { name })
  }

  /**
   * 鍒楀嚭鎵€锟?LSP 鏈嶅姟
   * @returns {LSPServerDef[]}
   */
  list() {
    return Array.from(this.servers.values())
  }

  /**
   * 鍒楀嚭鎵€鏈夊惎鐢ㄧ殑 LSP 鏈嶅姟
   * @returns {LSPServerDef[]}
   */
  listEnabled() {
    if (this.globalDisabled) return []
    return this.list().filter(s => !s.disabled)
  }

  /**
   * 鏍规嵁鏂囦欢鎵╁睍鍚嶆煡鎵惧尮閰嶇殑 LSP 鏈嶅姟
   * @param {string} filePath - 鏂囦欢璺緞
   * @returns {LSPServerDef[]} 鍖归厤鐨勬湇鍔″櫒鍒楄〃
   */
  findByExtension(filePath) {
    if (this.globalDisabled) return []

    const ext = extname(filePath).toLowerCase()
    return this.listEnabled().filter(s =>
      s.extensions.some(e => e.toLowerCase() === ext)
    )
  }

  /**
   * 鏍规嵁鏂囦欢鎵╁睍鍚嶆煡鎵剧涓€涓尮閰嶇殑 LSP 鏈嶅姟
   * @param {string} filePath - 鏂囦欢璺緞
   * @returns {LSPServerDef|null} 鍖归厤鐨勬湇鍔″櫒
   */
  findFirstByExtension(filePath) {
    const matches = this.findByExtension(filePath)
    return matches.length > 0 ? matches[0] : null
  }

  /**
   * 鎼滅储 LSP 鏈嶅姟
   * @param {string} query - 鎼滅储鍏抽敭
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
   * 璁剧疆鍏ㄥ眬绂佺敤
   * @param {boolean} disabled - 鏄惁绂佺敤
   */
  setGlobalDisabled(disabled) {
    this.globalDisabled = disabled
    this.emit('globalDisabled', { disabled })
  }

  /**
   * 绂佺敤鐗瑰畾鏈嶅姟
   * @param {string} name - 鏈嶅姟鍣ㄥ悕
   * @param {boolean} disabled - 鏄惁绂佺敤
   */
  setDisabled(name, disabled) {
    const server = this.servers.get(name)
    if (server) {
      server.disabled = disabled
      this.emit('disabled', { name, disabled })
    }
  }

  /**
   * 鑾峰彇鏀寔鐨勬墿灞曞悕鍒楄〃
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
   * 鑾峰彇鐘舵€佹憳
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

// 鍗曚緥
let _instance = null

/**
 * 鑾峰彇 LSP 娉ㄥ唽琛ㄥ崟锟? */
export function getLSPRegistry() {
  if (!_instance) {
    _instance = new LSPRegistry()
  }
  return _instance
}

/**
 * 閲嶇疆 LSP 娉ㄥ唽琛紙鐢ㄤ簬娴嬭瘯锟? */
export function resetLSPRegistry() {
  _instance = null
}
