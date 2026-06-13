// ============================================================
// ConfigLoader ?多源配置加载
// 全局、项目、环境变量配置加?// ============================================================

import { readFile, access } from 'fs/promises'
import { readFileSync } from 'fs'
import { join, resolve, dirname, isAbsolute } from 'path'
import { homedir } from 'os'
import { getDefaultConfig, validateConfig } from './ConfigSchema.mjs'
import { ConfigMerger } from './ConfigMerger.mjs'

/**
 * 配置文件名优先级
 */
const CONFIG_FILENAMES = [
  'mimocode.jsonc',
  'mimocode.json',
  'chovy.jsonc',
  'chovy.json',
  'cc.jsonc',
  'cc.json',
  'config.json',
]

/**
 * 全局配置目录
 */
const GLOBAL_CONFIG_DIR = join(homedir(), '.config', 'chovy')
const LEGACY_GLOBAL_CONFIG_DIRS = [
  join(homedir(), '.config', 'mimocode'),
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
 * 配置加载
   * - 加载全局配置
 * - 加载项目配置
 * - 加载环境变量配置
 * - 多层合并
 */
export class ConfigLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || GLOBAL_CONFIG_DIR
    this.globalDirs = options.globalDirs || (options.globalDir ? [this.globalDir] : [this.globalDir, ...LEGACY_GLOBAL_CONFIG_DIRS])
    this.configPath = options.configPath || process.env.CHOVY_CONFIG || process.env.MIMOCODE_CONFIG || process.env.cc_CONFIG
    this.disableProjectConfig = options.disableProjectConfig || process.env.CHOVY_DISABLE_PROJECT_CONFIG === '1' || process.env.MIMOCODE_DISABLE_PROJECT_CONFIG === '1'
    this.verbose = options.verbose || false
    this.merger = options.merger || new ConfigMerger()
    this.sources = []
  }

  /**
   * 加载完整配置
   * 合并顺序：默??全局 ?项目 ?环境变量
   * @returns {Promise<object>} 合并后的配置
   */
  async load() {
    this.sources = []
    let config = getDefaultConfig()

    // 1. 加载全局配置
    const globalConfig = await this.loadGlobal()
    config = this.merge(config, globalConfig)

    if (this.configPath) {
      config = this.merge(config, await this.loadFile(resolve(this.configPath)))
    }

    // 2. 加载项目配置
    if (!this.disableProjectConfig) {
      const projectConfig = await this.loadProject()
      config = this.merge(config, projectConfig)
    }

    // 3. 加载环境变量配置
    const envConfig = this.loadFromEnv()
    config = this.merge(config, envConfig)

    const inlineContent = process.env.CHOVY_CONFIG_CONTENT || process.env.MIMOCODE_CONFIG_CONTENT
    if (inlineContent) {
      config = this.merge(config, this.parseFile(inlineContent, 'CHOVY_CONFIG_CONTENT'))
      this.sources.push('CHOVY_CONFIG_CONTENT')
    }

    // 4. 设置默认用户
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
   * 加载全局配置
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
   * 加载项目配置
   * 向上查找配置文件，直到根目录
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

      // 检?.cc 目录
      for (const configDir of [join(dir, '.cc'), join(dir, '.chovy'), join(dir, '.mimocode')]) {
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
   * 从环境变量加载配?   */
  loadFromEnv() {
    const config = {}
    const env = process.env
    const first = (...names) => names.map(name => env[name]).find(value => value !== undefined && value !== '')

    const model = first('CHOVY_MODEL', 'MIMOCODE_MODEL', 'cc_MODEL')
    if (model) config.model = model

    const smallModel = first('CHOVY_SMALL_MODEL', 'MIMOCODE_SMALL_MODEL')
    if (smallModel) config.small_model = smallModel

    const defaultAgent = first('CHOVY_DEFAULT_AGENT', 'MIMOCODE_DEFAULT_AGENT', 'cc_DEFAULT_AGENT')
    if (defaultAgent) config.default_agent = defaultAgent

    const permission = first('CHOVY_PERMISSION', 'MIMOCODE_PERMISSION', 'cc_PERMISSION')
    if (permission) {
      try {
        config.permission = JSON.parse(permission)
      } catch {
        config.permission = permission
      }
    }

    const logLevel = first('CHOVY_LOG_LEVEL', 'MIMOCODE_LOG_LEVEL', 'cc_LOG_LEVEL')
    if (logLevel) config.logLevel = logLevel

    if (env.CHOVY_DISABLE_AUTOCOMPACT === '1' || env.MIMOCODE_DISABLE_AUTOCOMPACT === '1' || env.cc_DISABLE_AUTOCOMPACT === 'true') {
      config.compaction = { auto: false }
    }

    if (env.CHOVY_DISABLE_PRUNE === '1' || env.MIMOCODE_DISABLE_PRUNE === '1' || env.cc_DISABLE_PRUNE === 'true') {
      config.compaction = { ...(config.compaction || {}), prune: false }
    }

    const provider = first('CHOVY_PROVIDER', 'MIMOCODE_PROVIDER')
    if (provider && !config.model) config.model = provider

    return config
  }

  /**
   * 加载单个配置文件
   * @param {string} filepath - 文件路径
   * @returns {Promise<object>} 配置对象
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
   * 解析配置文件内容
   * 支持 JSON ?JSONC（带注释?JSON
   * @param {string} content - 文件内容
   * @param {string} filepath - 文件路径
   * @returns {object} 配置对象
   */
  parseFile(content, filepath) {
    // 移除 JSONC 注释，同时保留字符串中的 URL、正则片段等内容。
    const cleaned = stripJsonComments(content)

    try {
      const config = JSON.parse(cleaned)
      return this.substituteVariables(config, filepath)
    } catch (err) {
      throw new Error(`Failed to parse config file ${filepath}: ${err.message}`)
    }
  }

  /**
   * 替换变量
   * @param {object} obj - 配置对象
   * @param {string} filepath - 配置文件路径
   * @returns {object} 替换后的配置对象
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
   * 替换单个变量
   * @param {string} str - 字符
   * @param {string} filepath - 文件路径
   * @returns {string} 替换后的字符?   */
  replaceVariable(str, filepath) {
    if (typeof str !== 'string') return str

    // {env:VAR} - 环境变量
    const envMatch = str.match(/^\{env:(\w+)\}$/)
    if (envMatch) {
      const varName = envMatch[1]
      if (process.env[varName] === undefined) {
        throw new Error(`Missing environment variable reference ${varName} in config file ${filepath}`)
      }
      return process.env[varName]
    }

    // {file:path} - 文件内容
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
   * 深度合并配置
   * @param {object} target - 目标配置
   * @param {object} source - 源配
   * @returns {object} 合并后的配置
   */
  merge(target, source) {
    return this.merger.merge(target, source)
  }

  /**
   * 获取配置值（支持点号路径
   * @param {object} config - 配置对象
   * @param {string} path - 点号分隔的路
   * @param {*} defaultValue - 默认
   * @returns {*} 配置?   */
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
   * 设置配置值（支持点号路径
   * @param {object} config - 配置对象
   * @param {string} path - 点号分隔的路
   * @param {*} value - 配置?   */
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
