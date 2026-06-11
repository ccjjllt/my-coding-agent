// ============================================================
// VariableSubstitution �?变量替换
// 支持 {env:VAR} �?{file:path} 替换
// ============================================================

import { readFileSync } from 'fs'
import { join, dirname, resolve } from 'path'
import { homedir } from 'os'

/**
 * 变量替换�? * - {env:VAR} - 环境变量替换
 * - {file:path} - 文件内容替换
 */
export class VariableSubstitution {
  /**
   * @param {object} options
   * @param {string} [options.basePath] - 基础路径（用于相对路径解析）
   * @param {boolean} [options.silent] - 是否静默处理错误
   */
  constructor(options = {}) {
    this.basePath = options.basePath || process.cwd()
    this.silent = options.silent ?? true
  }

  /**
   * 替换配置中的所有变�?   * @param {object} config - 配置对象
   * @returns {object} 替换后的配置对象
   */
  substitute(config) {
    return this._processValue(config)
  }

  /**
   * 处理�?   * @param {*} value - 要处理的�?   * @returns {*} 处理后的�?   */
  _processValue(value) {
    if (typeof value === 'string') {
      return this._replaceString(value)
    }

    if (Array.isArray(value)) {
      return value.map(item => this._processValue(item))
    }

    if (value && typeof value === 'object') {
      const result = {}
      for (const [key, val] of Object.entries(value)) {
        result[key] = this._processValue(val)
      }
      return result
    }

    return value
  }

  /**
   * 替换字符串中的变�?   * @param {string} str - 输入字符�?   * @returns {string} 替换后的字符�?   */
  _replaceString(str) {
    if (typeof str !== 'string') return str

    // 检查是否是纯变量引用（整个字符串就是一个变量）
    const pureEnvMatch = str.match(/^\{env:(\w+)\}$/)
    if (pureEnvMatch) {
      return this._getEnvVar(pureEnvMatch[1])
    }

    const pureFileMatch = str.match(/^\{file:(.+)\}$/)
    if (pureFileMatch) {
      return this._getFileContent(pureFileMatch[1])
    }

    // 替换字符串中的变量引�?    return str.replace(/\{env:(\w+)\}/g, (match, varName) => {
      return this._getEnvVar(varName)
    }).replace(/\{file:(.+?)\}/g, (match, filePath) => {
      return this._getFileContent(filePath)
    })
  }

  /**
   * 获取环境变量
   * @param {string} varName - 变量�?   * @returns {string} 变量�?   */
  _getEnvVar(varName) {
    const value = process.env[varName]
    if (value === undefined) {
      if (!this.silent) {
        console.warn(`Environment variable "${varName}" is not set`)
      }
      return ''
    }
    return value
  }

  /**
   * 获取文件内容
   * @param {string} filePath - 文件路径
   * @returns {string} 文件内容
   */
  _getFileContent(filePath) {
    try {
      let resolvedPath = filePath

      // 处理 ~ 开头的路径
      if (filePath.startsWith('~')) {
        resolvedPath = join(homedir(), filePath.slice(1))
      }
      // 处理相对路径
      else if (!filePath.startsWith('/')) {
        resolvedPath = join(this.basePath, filePath)
      }

      const content = readFileSync(resolvedPath, 'utf-8')
      return content.trim()
    } catch (err) {
      if (!this.silent) {
        console.warn(`Failed to read file "${filePath}": ${err.message}`)
      }
      return ''
    }
  }

  /**
   * 检查字符串是否包含变量
   * @param {string} str - 输入字符�?   * @returns {boolean} 是否包含变量
   */
  static hasVariable(str) {
    if (typeof str !== 'string') return false
    return /\{env:\w+\}|\{file:.+?\}/.test(str)
  }

  /**
   * 提取字符串中的所有变量引�?   * @param {string} str - 输入字符�?   * @returns {Array<{ type: string, name: string }>} 变量列表
   */
  static extractVariables(str) {
    if (typeof str !== 'string') return []

    const variables = []

    // 提取环境变量
    const envRegex = /\{env:(\w+)\}/g
    let match
    while ((match = envRegex.exec(str)) !== null) {
      variables.push({ type: 'env', name: match[1] })
    }

    // 提取文件引用
    const fileRegex = /\{file:(.+?)\}/g
    while ((match = fileRegex.exec(str)) !== null) {
      variables.push({ type: 'file', name: match[1] })
    }

    return variables
  }
}
