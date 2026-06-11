// ============================================================
// ConfigLoader �?多源配置加载
// 全局、项目、环境变量配置加�?// ============================================================

import { readFile, access, readdir } from 'fs/promises'
import { join, resolve, dirname } from 'path'
import { homedir } from 'os'
import { getDefaultConfig, validateConfig } from './ConfigSchema.mjs'

/**
 * 配置文件名优先级
 */
const CONFIG_FILENAMES = [
  'cc.jsonc',
  'cc.json',
  'config.json',
]

/**
 * 全局配置目录
 */
const GLOBAL_CONFIG_DIR = join(homedir(), '.config', 'cc')

/**
 * 配置加载�? * - 加载全局配置
 * - 加载项目配置
 * - 加载环境变量配置
 * - 多层合并
 */
export class ConfigLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || GLOBAL_CONFIG_DIR
    this.verbose = options.verbose || false
  }

  /**
   * 加载完整配置
   * 合并顺序：默�?�?全局 �?项目 �?环境变量
   * @returns {Promise<object>} 合并后的配置
   */
  async load() {
    let config = getDefaultConfig()

    // 1. 加载全局配置
    const globalConfig = await this.loadGlobal()
    config = this.merge(config, globalConfig)

    // 2. 加载项目配置
    const projectConfig = await this.loadProject()
    config = this.merge(config, projectConfig)

    // 3. 加载环境变量配置
    const envConfig = this.loadFromEnv()
    config = this.merge(config, envConfig)

    // 4. 设置默认用户�?    if (!config.username) {
      try {
        const os = await import('os')
        config.username = os.default.userInfo().username
      } catch {}
    }

    return config
  }

  /**
   * 加载全局配置
   */
  async loadGlobal() {
    let config = {}

    for (const filename of CONFIG_FILENAMES) {
      const filepath = join(this.globalDir, filename)
      try {
        const fileConfig = await this.loadFile(filepath)
        config = this.merge(config, fileConfig)
      } catch {
        // 文件不存在，跳过
      }
    }

    return config
  }

  /**
   * 加载项目配置
   * 向上查找配置文件，直到根目录
   */
  async loadProject() {
    let config = {}
    let dir = this.cwd
    const root = resolve('/')

    while (dir !== root) {
      for (const filename of CONFIG_FILENAMES) {
        const filepath = join(dir, filename)
        try {
          const fileConfig = await this.loadFile(filepath)
          config = this.merge(config, fileConfig)
        } catch {
          // 文件不存在，跳过
        }
      }

      // 检�?.cc 目录
      const ccDir = join(dir, '.cc')
      try {
        await access(ccDir)
        for (const filename of CONFIG_FILENAMES) {
          const filepath = join(ccDir, filename)
          try {
            const fileConfig = await this.loadFile(filepath)
            config = this.merge(config, fileConfig)
          } catch {
            // 文件不存在，跳过
          }
        }
      } catch {
        // 目录不存在，跳过
      }

      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }

    return config
  }

  /**
   * 从环境变量加载配�?   */
  loadFromEnv() {
    const config = {}

    // cc_MODEL
    if (process.env.cc_MODEL) {
      config.model = process.env.cc_MODEL
    }

    // cc_DEFAULT_AGENT
    if (process.env.cc_DEFAULT_AGENT) {
      config.default_agent = process.env.cc_DEFAULT_AGENT
    }

    // cc_PERMISSION
    if (process.env.cc_PERMISSION) {
      try {
        config.permission = JSON.parse(process.env.cc_PERMISSION)
      } catch {
        // 解析失败，跳�?      }
    }

    // cc_LOG_LEVEL
    if (process.env.cc_LOG_LEVEL) {
      config.logLevel = process.env.cc_LOG_LEVEL
    }

    // cc_DISABLE_AUTOCOMPACT
    if (process.env.cc_DISABLE_AUTOCOMPACT === 'true') {
      config.compaction = { auto: false }
    }

    // cc_DISABLE_PRUNE
    if (process.env.cc_DISABLE_PRUNE === 'true') {
      config.compaction = { ...(config.compaction || {}), prune: false }
    }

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
      return this.parseFile(content, filepath)
    } catch (err) {
      if (err.code === 'ENOENT') {
        return {}
      }
      throw err
    }
  }

  /**
   * 解析配置文件内容
   * 支持 JSON �?JSONC（带注释�?JSON�?   * @param {string} content - 文件内容
   * @param {string} filepath - 文件路径
   * @returns {object} 配置对象
   */
  parseFile(content, filepath) {
    // 移除 JSONC 注释
    const cleaned = content
      .replace(/\/\/.*$/gm, '')  // 单行注释
      .replace(/\/\*[\s\S]*?\*\//g, '')  // 多行注释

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
   * @param {string} str - 字符�?   * @param {string} filepath - 文件路径
   * @returns {string} 替换后的字符�?   */
  replaceVariable(str, filepath) {
    if (typeof str !== 'string') return str

    // {env:VAR} - 环境变量
    const envMatch = str.match(/^\{env:(\w+)\}$/)
    if (envMatch) {
      return process.env[envMatch[1]] || ''
    }

    // {file:path} - 文件内容
    const fileMatch = str.match(/^\{file:(.+)\}$/)
    if (fileMatch) {
      try {
        const { readFileSync } = require('fs')
        let filePath = fileMatch[1]
        if (filePath.startsWith('~')) {
          filePath = join(homedir(), filePath.slice(1))
        } else if (!filePath.startsWith('/')) {
          filePath = join(dirname(filepath), filePath)
        }
        return readFileSync(filePath, 'utf-8').trim()
      } catch {
        return ''
      }
    }

    return str
  }

  /**
   * 深度合并配置
   * @param {object} target - 目标配置
   * @param {object} source - 源配�?   * @returns {object} 合并后的配置
   */
  merge(target, source) {
    if (!source || typeof source !== 'object') return target
    if (!target || typeof target !== 'object') return source

    const result = { ...target }

    for (const [key, value] of Object.entries(source)) {
      if (value === undefined) continue

      if (Array.isArray(value)) {
        // 数组字段：合并去�?        if (key === 'instructions' || key === 'plugin') {
          result[key] = [...new Set([...(result[key] || []), ...value])]
        } else {
          result[key] = value
        }
      } else if (value && typeof value === 'object') {
        // 对象字段：递归合并
        result[key] = this.merge(result[key] || {}, value)
      } else {
        // 其他字段：直接覆�?        result[key] = value
      }
    }

    return result
  }

  /**
   * 获取配置值（支持点号路径�?   * @param {object} config - 配置对象
   * @param {string} path - 点号分隔的路�?   * @param {*} defaultValue - 默认�?   * @returns {*} 配置�?   */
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
   * 设置配置值（支持点号路径�?   * @param {object} config - 配置对象
   * @param {string} path - 点号分隔的路�?   * @param {*} value - 配置�?   */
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
