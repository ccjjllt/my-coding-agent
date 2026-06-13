// ============================================================
// FormatterRegistry 锟?鏍煎紡鍖栧伐鍏锋敞鍐岃〃
// 绠＄悊鏍煎紡鍖栧伐鍏锋敞鍐屻€佹煡鎵俱€佹寜鎵╁睍鍚嶅尮锟?// ============================================================

import { EventEmitter } from 'events'
import { extname } from 'path'

/**
 * 鏍煎紡鍖栧伐鍏峰畾
   * @typedef {Object} FormatterDef
 * @property {string} name - 宸ュ叿鍚嶇О
 * @property {string[]} extensions - 鏀寔鐨勬枃浠舵墿灞曞悕
 * @property {string[]} command - 鎵ц鍛戒护
 * @property {Object} [environment] - 鐜鍙橀噺
 * @property {boolean} [disabled] - 鏄惁绂佺敤
 * @property {string} [configFile] - 閰嶇疆鏂囦欢璺緞
 */

/**
 * 鏍煎紡鍖栧伐鍏锋敞鍐岃〃
 * - 绠＄悊鎵€鏈夋牸寮忓寲宸ュ叿
 * - 鎸夋墿灞曞悕鍖归厤宸ュ叿
 * - 鏀寔鑷畾涔夊伐锟? */
export class FormatterRegistry extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, FormatterDef>} 宸ュ叿鏄犲皠 */
    this.formatters = new Map()
    /** @type {boolean} 鍏ㄥ眬绂佺敤 */
    this.globalDisabled = false
  }

  /**
   * 娉ㄥ唽鏍煎紡鍖栧伐
   * @param {FormatterDef} formatter - 宸ュ叿瀹氫箟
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
   * 瑕嗙洊鎴栨柊澧炴牸寮忓寲宸ュ叿銆?   * @param {string} name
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
   * 搴旂敤 chovy.json 涓殑 formatter 閰嶇疆銆?   * @param {object|false} config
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
   * 鎵归噺娉ㄥ唽鏍煎紡鍖栧伐
   * @param {FormatterDef[]} formatters - 宸ュ叿鍒楄〃
   */
  registerAll(formatters) {
    for (const formatter of formatters) {
      this.register(formatter)
    }
  }

  /**
   * 鑾峰彇鏍煎紡鍖栧伐
   * @param {string} name - 宸ュ叿鍚嶇О
   * @returns {FormatterDef|undefined}
   */
  get(name) {
    return this.formatters.get(name)
  }

  /**
   * 妫€鏌ュ伐鍏锋槸鍚﹀瓨
   * @param {string} name - 宸ュ叿鍚嶇О
   * @returns {boolean}
   */
  has(name) {
    return this.formatters.has(name)
  }

  /**
   * 鍒犻櫎鏍煎紡鍖栧伐
   * @param {string} name - 宸ュ叿鍚嶇О
   */
  unregister(name) {
    this.formatters.delete(name)
    this.emit('unregistered', { name })
  }

  /**
   * 鍒楀嚭鎵€鏈夋牸寮忓寲宸ュ叿
   * @returns {FormatterDef[]}
   */
  list() {
    return Array.from(this.formatters.values())
  }

  /**
   * 鍒楀嚭鎵€鏈夊惎鐢ㄧ殑鏍煎紡鍖栧伐
   * @returns {FormatterDef[]}
   */
  listEnabled() {
    if (this.globalDisabled) return []
    return this.list().filter(f => !f.disabled)
  }

  /**
   * 鏍规嵁鏂囦欢鎵╁睍鍚嶆煡鎵惧尮閰嶇殑鏍煎紡鍖栧伐
   * @param {string} filePath - 鏂囦欢璺緞
   * @returns {FormatterDef[]} 鍖归厤鐨勫伐鍏峰垪锟?   */
  findByExtension(filePath) {
    if (this.globalDisabled) return []

    const ext = extname(filePath).toLowerCase()
    return this.listEnabled().filter(f =>
      f.extensions.some(e => e.toLowerCase() === ext)
    )
  }

  /**
   * 鏍规嵁鏂囦欢鎵╁睍鍚嶆煡鎵剧涓€涓尮閰嶇殑鏍煎紡鍖栧伐
   * @param {string} filePath - 鏂囦欢璺緞
   * @returns {FormatterDef|null} 鍖归厤鐨勫伐锟?   */
  findFirstByExtension(filePath) {
    const matches = this.findByExtension(filePath)
    return matches.length > 0 ? matches[0] : null
  }

  /**
   * 鎼滅储鏍煎紡鍖栧伐
   * @param {string} query - 鎼滅储鍏抽敭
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
   * 璁剧疆鍏ㄥ眬绂佺敤
   * @param {boolean} disabled - 鏄惁绂佺敤
   */
  setGlobalDisabled(disabled) {
    this.globalDisabled = disabled
    this.emit('globalDisabled', { disabled })
  }

  /**
   * 绂佺敤鐗瑰畾宸ュ叿
   * @param {string} name - 宸ュ叿鍚嶇О
   * @param {boolean} disabled - 鏄惁绂佺敤
   */
  setDisabled(name, disabled) {
    const formatter = this.formatters.get(name)
    if (formatter) {
      formatter.disabled = disabled
      this.emit('disabled', { name, disabled })
    }
  }

  /**
   * 鑾峰彇鏀寔鐨勬墿灞曞悕鍒楄〃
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
   * 鑾峰彇鐘舵€佹憳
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

// 鍗曚緥
let _instance = null

/**
 * 鑾峰彇鏍煎紡鍖栧伐鍏锋敞鍐岃〃鍗曚緥
 */
export function getFormatterRegistry() {
  if (!_instance) {
    _instance = new FormatterRegistry()
  }
  return _instance
}

/**
 * 閲嶇疆鏍煎紡鍖栧伐鍏锋敞鍐岃〃锛堢敤浜庢祴璇曪級
 */
export function resetFormatterRegistry() {
  _instance = null
}
