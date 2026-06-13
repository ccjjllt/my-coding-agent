// ============================================================
// ConfigLoader ?澶氭簮閰嶇疆鍔犺浇
// 鍏ㄥ眬銆侀」鐩€佺幆澧冨彉閲忛厤缃姞?// ============================================================

import { readFile, access } from 'fs/promises'
import { readFileSync } from 'fs'
import { join, resolve, dirname, isAbsolute } from 'path'
import { homedir } from 'os'
import { getDefaultConfig, validateConfig } from './ConfigSchema.mjs'
import { ConfigMerger } from './ConfigMerger.mjs'

/**
 * 閰嶇疆鏂囦欢鍚嶄紭鍏堢骇
 */
const CONFIG_FILENAMES = [
  'chovy.jsonc',
  'chovy.json',
  'cc.jsonc',
  'cc.json',
  'chovy.jsonc',
  'chovy.json',
  'config.json',
]

/**
 * 鍏ㄥ眬閰嶇疆鐩綍
 */
const GLOBAL_CONFIG_DIR = join(homedir(), '.config', 'chovy')
const LEGACY_GLOBAL_CONFIG_DIRS = [
  join(homedir(), '.config', 'chovy'),
  join(homedir(), '.config', 'cc'),
]

function stripJsonComments(content) {
  let out = ''
  let inString = false
  let quote = ''
  let escaped = false

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]
    const next = content[i + 1]

    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === quote) {
        inString = false
        quote = ''
      }
      continue
    }

    if (ch === '"' || ch === "'") {
      inString = true
      quote = ch
      out += ch
      continue
    }

    if (ch === '/' && next === '/') {
      while (i < content.length && content[i] !== '\n') i++
      out += '\n'
      continue
    }

    if (ch === '/' && next === '*') {
      i += 2
      while (i < content.length && !(content[i] === '*' && content[i + 1] === '/')) {
        if (content[i] === '\n') out += '\n'
        i++
      }
      i++
      continue
    }

    out += ch
  }

  return out
}

/**
 * 閰嶇疆鍔犺浇
   * - 鍔犺浇鍏ㄥ眬閰嶇疆
 * - 鍔犺浇椤圭洰閰嶇疆
 * - 鍔犺浇鐜鍙橀噺閰嶇疆
 * - 澶氬眰鍚堝苟
 */
export class ConfigLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || GLOBAL_CONFIG_DIR
    this.globalDirs = options.globalDirs || (options.globalDir ? [this.globalDir] : [this.globalDir, ...LEGACY_GLOBAL_CONFIG_DIRS])
    this.configPath = options.configPath || process.env.CHOVY_CONFIG || process.env.chovy_CONFIG || process.env.cc_CONFIG
    this.disableProjectConfig = options.disableProjectConfig || process.env.CHOVY_DISABLE_PROJECT_CONFIG === '1' || process.env.chovy_DISABLE_PROJECT_CONFIG === '1'
    this.verbose = options.verbose || false
    this.merger = options.merger || new ConfigMerger()
    this.sources = []
  }

  /**
   * 鍔犺浇瀹屾暣閰嶇疆
   * 鍚堝苟椤哄簭锛氶粯??鍏ㄥ眬 ?椤圭洰 ?鐜鍙橀噺
   * @returns {Promise<object>} 鍚堝苟鍚庣殑閰嶇疆
   */
  async load() {
    this.sources = []
    let config = getDefaultConfig()

    // 1. 鍔犺浇鍏ㄥ眬閰嶇疆
    const globalConfig = await this.loadGlobal()
    config = this.merge(config, globalConfig)

    if (this.configPath) {
      config = this.merge(config, await this.loadFile(resolve(this.configPath)))
    }

    // 2. 鍔犺浇椤圭洰閰嶇疆
    if (!this.disableProjectConfig) {
      const projectConfig = await this.loadProject()
      config = this.merge(config, projectConfig)
    }

    // 3. 鍔犺浇鐜鍙橀噺閰嶇疆
    const envConfig = this.loadFromEnv()
    config = this.merge(config, envConfig)

    const inlineContent = process.env.CHOVY_CONFIG_CONTENT || process.env.chovy_CONFIG_CONTENT
    if (inlineContent) {
      config = this.merge(config, this.parseFile(inlineContent, 'CHOVY_CONFIG_CONTENT'))
      this.sources.push('CHOVY_CONFIG_CONTENT')
    }

    // 4. 璁剧疆榛樿鐢ㄦ埛
    if (!config.username) {
      try {
        const os = await import('os')
        config.username = os.default.userInfo().username
      } catch {}
    }

    const validation = validateConfig(config)
    if (!validation.valid) {
      throw new Error(`Invalid config:\n${validation.errors.map(e => `  - ${e}`).join('\n')}`)
    }

    Object.defineProperty(config, '_sources', {
      value: [...this.sources],
      enumerable: false,
      configurable: true,
    })

    return config
  }

  /**
   * 鍔犺浇鍏ㄥ眬閰嶇疆
   */
  async loadGlobal() {
    let config = {}

    for (const dir of this.globalDirs) {
      for (const filename of CONFIG_FILENAMES) {
        const filepath = join(dir, filename)
        try {
          const fileConfig = await this.loadFile(filepath)
          config = this.merge(config, fileConfig)
        } catch (err) {
          if (err.code !== 'ENOENT') throw err
        }
      }
    }

    return config
  }

  /**
   * 鍔犺浇椤圭洰閰嶇疆
   * 鍚戜笂鏌ユ壘閰嶇疆鏂囦欢锛岀洿鍒版牴鐩綍
   */
  async loadProject() {
    const configs = []
    let dir = resolve(this.cwd)
    const root = resolve('/')

    while (dir !== root) {
      for (const filename of CONFIG_FILENAMES) {
        const filepath = join(dir, filename)
        try {
          configs.push({ filepath, config: await this.loadFile(filepath) })
        } catch (err) {
          if (err.code !== 'ENOENT') throw err
        }
      }

      // 妫€?.cc 鐩綍
      for (const configDir of [join(dir, '.cc'), join(dir, '.chovy'), join(dir, '.chovy')]) {
        try {
          await access(configDir)
          for (const filename of CONFIG_FILENAMES) {
            const filepath = join(configDir, filename)
            try {
              configs.push({ filepath, config: await this.loadFile(filepath) })
            } catch (err) {
              if (err.code !== 'ENOENT') throw err
            }
          }
        } catch (err) {
          if (err.code !== 'ENOENT') {
            // access() may also fail with permission errors; keep those visible.
            throw err
          }
        }
      }

      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }

    return configs.reverse().reduce((acc, item) => this.merge(acc, item.config), {})
  }

  /**
   * 浠庣幆澧冨彉閲忓姞杞介厤?   */
  loadFromEnv() {
    const config = {}
    const env = process.env
    const first = (...names) => names.map(name => env[name]).find(value => value !== undefined && value !== '')

    const model = first('CHOVY_MODEL', 'CHOVY_MODEL', 'cc_MODEL')
    if (model) config.model = model

    const smallModel = first('CHOVY_SMALL_MODEL', 'CHOVY_SMALL_MODEL')
    if (smallModel) config.small_model = smallModel

    const defaultAgent = first('CHOVY_DEFAULT_AGENT', 'CHOVY_DEFAULT_AGENT', 'cc_DEFAULT_AGENT')
    if (defaultAgent) config.default_agent = defaultAgent

    const permission = first('CHOVY_PERMISSION', 'CHOVY_PERMISSION', 'cc_PERMISSION')
    if (permission) {
      try {
        config.permission = JSON.parse(permission)
      } catch {
        config.permission = permission
      }
    }

    const logLevel = first('CHOVY_LOG_LEVEL', 'CHOVY_LOG_LEVEL', 'cc_LOG_LEVEL')
    if (logLevel) config.logLevel = logLevel

    if (env.CHOVY_DISABLE_AUTOCOMPACT === '1' || env.chovy_DISABLE_AUTOCOMPACT === '1' || env.cc_DISABLE_AUTOCOMPACT === 'true') {
      config.compaction = { auto: false }
    }

    if (env.CHOVY_DISABLE_PRUNE === '1' || env.chovy_DISABLE_PRUNE === '1' || env.cc_DISABLE_PRUNE === 'true') {
      config.compaction = { ...(config.compaction || {}), prune: false }
    }

    const provider = first('CHOVY_PROVIDER', 'CHOVY_PROVIDER')
    if (provider && !config.model) config.model = provider

    return config
  }

  /**
   * 鍔犺浇鍗曚釜閰嶇疆鏂囦欢
   * @param {string} filepath - 鏂囦欢璺緞
   * @returns {Promise<object>} 閰嶇疆瀵硅薄
   */
  async loadFile(filepath) {
    try {
      const content = await readFile(filepath, 'utf-8')
      const parsed = this.parseFile(content, filepath)
      if (Object.keys(parsed).length > 0) this.sources.push(filepath)
      return parsed
    } catch (err) {
      if (err.code === 'ENOENT') {
        return {}
      }
      throw err
    }
  }

  /**
   * 瑙ｆ瀽閰嶇疆鏂囦欢鍐呭
   * 鏀寔 JSON ?JSONC锛堝甫娉ㄩ噴?JSON
   * @param {string} content - 鏂囦欢鍐呭
   * @param {string} filepath - 鏂囦欢璺緞
   * @returns {object} 閰嶇疆瀵硅薄
   */
  parseFile(content, filepath) {
    // 绉婚櫎 JSONC 娉ㄩ噴锛屽悓鏃朵繚鐣欏瓧绗︿覆涓殑 URL銆佹鍒欑墖娈电瓑鍐呭銆?
    const cleaned = stripJsonComments(content)

    try {
      const config = JSON.parse(cleaned)
      return this.substituteVariables(config, filepath)
    } catch (err) {
      throw new Error(`Failed to parse config file ${filepath}: ${err.message}`)
    }
  }

  /**
   * 鏇挎崲鍙橀噺
   * @param {object} obj - 閰嶇疆瀵硅薄
   * @param {string} filepath - 閰嶇疆鏂囦欢璺緞
   * @returns {object} 鏇挎崲鍚庣殑閰嶇疆瀵硅薄
   */
  substituteVariables(obj, filepath) {
    if (typeof obj === 'string') {
      return this.replaceVariable(obj, filepath)
    }

    if (Array.isArray(obj)) {
      return obj.map(item => this.substituteVariables(item, filepath))
    }

    if (obj && typeof obj === 'object') {
      const result = {}
      for (const [key, value] of Object.entries(obj)) {
        result[key] = this.substituteVariables(value, filepath)
      }
      return result
    }

    return obj
  }

  /**
   * 鏇挎崲鍗曚釜鍙橀噺
   * @param {string} str - 瀛楃
   * @param {string} filepath - 鏂囦欢璺緞
   * @returns {string} 鏇挎崲鍚庣殑瀛楃?   */
  replaceVariable(str, filepath) {
    if (typeof str !== 'string') return str

    // {env:VAR} - 鐜鍙橀噺
    const envMatch = str.match(/^\{env:(\w+)\}$/)
    if (envMatch) {
      const varName = envMatch[1]
      if (process.env[varName] === undefined) {
        throw new Error(`Missing environment variable reference ${varName} in config file ${filepath}`)
      }
      return process.env[varName]
    }

    // {file:path} - 鏂囦欢鍐呭
    const fileMatch = str.match(/^\{file:(.+)\}$/)
    if (fileMatch) {
      let filePath = fileMatch[1]
      if (filePath.startsWith('~')) {
        filePath = join(homedir(), filePath.slice(1))
      } else if (!isAbsolute(filePath)) {
        filePath = join(dirname(filepath), filePath)
      }
      try {
        return readFileSync(filePath, 'utf-8').trim()
      } catch (err) {
        throw new Error(`Failed to read config file reference ${fileMatch[1]} resolved to ${filePath}: ${err.message}`)
      }
    }

    return str
  }

  /**
   * 娣卞害鍚堝苟閰嶇疆
   * @param {object} target - 鐩爣閰嶇疆
   * @param {object} source - 婧愰厤
   * @returns {object} 鍚堝苟鍚庣殑閰嶇疆
   */
  merge(target, source) {
    return this.merger.merge(target, source)
  }

  /**
   * 鑾峰彇閰嶇疆鍊硷紙鏀寔鐐瑰彿璺緞
   * @param {object} config - 閰嶇疆瀵硅薄
   * @param {string} path - 鐐瑰彿鍒嗛殧鐨勮矾
   * @param {*} defaultValue - 榛樿
   * @returns {*} 閰嶇疆?   */
  static get(config, path, defaultValue) {
    const parts = path.split('.')
    let current = config

    for (const part of parts) {
      if (current == null || typeof current !== 'object') {
        return defaultValue
      }
      current = current[part]
    }

    return current ?? defaultValue
  }

  /**
   * 璁剧疆閰嶇疆鍊硷紙鏀寔鐐瑰彿璺緞
   * @param {object} config - 閰嶇疆瀵硅薄
   * @param {string} path - 鐐瑰彿鍒嗛殧鐨勮矾
   * @param {*} value - 閰嶇疆?   */
  static set(config, path, value) {
    const parts = path.split('.')
    let current = config

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]
      if (current[part] == null || typeof current[part] !== 'object') {
        current[part] = {}
      }
      current = current[part]
    }

    current[parts[parts.length - 1]] = value
  }
}
