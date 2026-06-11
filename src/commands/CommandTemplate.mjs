// ============================================================
// CommandTemplate �?模板处理
// 占位符替换、Shell 输出注入、文件引�?// ============================================================

import { readFileSync } from 'fs'
import { execSync } from 'child_process'
import { join, dirname, resolve } from 'path'

/**
 * 模板处理�? * - $ARGUMENTS 替换
 * - $1, $2, ... 位置参数替换
 * - !`command` Shell 输出注入
 * - @filename 文件引用
 */
export class CommandTemplate {
  /**
   * @param {object} options
   * @param {string} [options.cwd] - 工作目录
   * @param {boolean} [options.silent] - 是否静默处理错误
   */
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.silent = options.silent ?? true
  }

  /**
   * 处理模板
   * @param {string} template - 模板内容
   * @param {string} args - 命令参数
   * @returns {Promise<string>} 处理后的模板
   */
  async process(template, args = '') {
    let result = template

    // 1. 替换 $ARGUMENTS
    result = result.replace(/\$ARGUMENTS/g, args)

    // 2. 替换位置参数 $1, $2, ...
    const params = this._parseParams(args)
    result = result.replace(/\$(\d+)/g, (match, index) => {
      const idx = parseInt(index, 10) - 1
      return params[idx] || ''
    })

    // 3. 注入 Shell 输出 !`command`
    result = await this._injectShellOutput(result)

    // 4. 注入文件引用 @filename
    result = this._injectFileReferences(result)

    return result
  }

  /**
   * 解析参数
   * @param {string} args - 参数字符�?   * @returns {string[]} 参数数组
   */
  _parseParams(args) {
    if (!args) return []

    // 支持引号包裹的参�?    const params = []
    let current = ''
    let inQuote = false
    let quoteChar = ''

    for (const char of args) {
      if (inQuote) {
        if (char === quoteChar) {
          inQuote = false
        } else {
          current += char
        }
      } else if (char === '"' || char === "'") {
        inQuote = true
        quoteChar = char
      } else if (char === ' ' || char === '\t') {
        if (current) {
          params.push(current)
          current = ''
        }
      } else {
        current += char
      }
    }

    if (current) {
      params.push(current)
    }

    return params
  }

  /**
   * 注入 Shell 输出
   * @param {string} template - 模板内容
   * @returns {Promise<string>} 处理后的模板
   */
  async _injectShellOutput(template) {
    const regex = /!`([^`]+)`/g
    const matches = [...template.matchAll(regex)]

    if (matches.length === 0) return template

    let result = template
    for (const match of matches) {
      const fullMatch = match[0]
      const command = match[1]

      try {
        const output = execSync(command, {
          cwd: this.cwd,
          encoding: 'utf-8',
          timeout: 30000,
          maxBuffer: 1024 * 1024,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        result = result.replace(fullMatch, output.trim())
      } catch (err) {
        if (!this.silent) {
          console.warn(`Failed to execute shell command "${command}": ${err.message}`)
        }
        result = result.replace(fullMatch, `[Command failed: ${command}]`)
      }
    }

    return result
  }

  /**
   * 注入文件引用
   * @param {string} template - 模板内容
   * @returns {string} 处理后的模板
   */
  _injectFileReferences(template) {
    const regex = /@([^\s@]+)/g
    const matches = [...template.matchAll(regex)]

    if (matches.length === 0) return template

    let result = template
    for (const match of matches) {
      const fullMatch = match[0]
      const filepath = match[1]

      // 跳过看起来不像文件路径的匹配
      if (!filepath.includes('/') && !filepath.includes('.') && !filepath.startsWith('~')) {
        continue
      }

      try {
        let resolvedPath = filepath
        if (filepath.startsWith('~')) {
          const os = require('os')
          resolvedPath = join(os.homedir(), filepath.slice(1))
        } else if (!filepath.startsWith('/')) {
          resolvedPath = join(this.cwd, filepath)
        }

        const content = readFileSync(resolvedPath, 'utf-8')
        const truncated = content.length > 10000
          ? content.slice(0, 10000) + '\n\n... (truncated)'
          : content

        result = result.replace(fullMatch, `\`\`\`\n${truncated}\n\`\`\``)
      } catch (err) {
        if (!this.silent) {
          console.warn(`Failed to read file "${filepath}": ${err.message}`)
        }
        // 保留原始引用
      }
    }

    return result
  }
}

/**
 * 处理模板（快捷函数）
 * @param {string} template - 模板内容
 * @param {string} args - 命令参数
 * @param {object} [options] - 选项
 * @returns {Promise<string>} 处理后的模板
 */
export async function processTemplate(template, args, options) {
  const processor = new CommandTemplate(options)
  return processor.process(template, args)
}
