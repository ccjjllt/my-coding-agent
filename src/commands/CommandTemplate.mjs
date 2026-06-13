// ============================================================
// CommandTemplate ?模板处理
// 占位符替换、Shell 输出注入、文件引?// ============================================================

import { readFileSync } from 'fs'
import { execSync } from 'child_process'
import { join, isAbsolute } from 'path'
import { homedir } from 'os'
import { bashToolHasPermission } from '../permissions/bashPermissions.mjs'

export const MAX_TEMPLATE_SHELL_COMMANDS = 5
export const MAX_TEMPLATE_SHELL_COMMAND_LENGTH = 200
export const MAX_TEMPLATE_SHELL_OUTPUT_BYTES = 64 * 1024
export const TEMPLATE_SHELL_TIMEOUT_MS = 10000

/**
 * 模板处理
   * - $ARGUMENTS 替换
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
    this.homeDir = options.homeDir || homedir()
    this.silent = options.silent ?? true
    this.allowUnsafeShellOutput = options.allowUnsafeShellOutput ?? false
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
   * @param {string} args - 参数字符
   * @returns {string[]} 参数数组
   */
  _parseParams(args) {
    if (!args) return []

    // 支持引号包裹的参
    const params = []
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

    if (matches.length > MAX_TEMPLATE_SHELL_COMMANDS) {
      return template.replace(regex, '[Command blocked: too many shell injections]')
    }

    let result = template
    for (const match of matches) {
      const fullMatch = match[0]
      const command = match[1]

      const guard = this._checkShellInjection(command)
      if (!guard.allowed) {
        result = result.replace(fullMatch, `[Command blocked: ${guard.reason}]`)
        continue
      }

      try {
        const output = execSync(command, {
          cwd: this.cwd,
          encoding: 'utf-8',
          timeout: TEMPLATE_SHELL_TIMEOUT_MS,
          maxBuffer: MAX_TEMPLATE_SHELL_OUTPUT_BYTES * 2,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        result = result.replace(fullMatch, this._formatShellOutput(output))
      } catch (err) {
        if (!this.silent) {
          console.warn(`Failed to execute shell command "${command}": ${err.message}`)
        }
        result = result.replace(fullMatch, `[Command failed: ${command}]`)
      }
    }

    return result
  }

  _checkShellInjection(command) {
    if (command.length > MAX_TEMPLATE_SHELL_COMMAND_LENGTH) {
      return { allowed: false, reason: `command too long (${command.length}/${MAX_TEMPLATE_SHELL_COMMAND_LENGTH})` }
    }

    const permission = bashToolHasPermission(command)
    if (permission.behavior === 'allow') return { allowed: true }
    if (this.allowUnsafeShellOutput) return { allowed: true }
    return { allowed: false, reason: permission.reason || permission.message || 'command requires confirmation' }
  }

  _formatShellOutput(output) {
    const text = String(output || '').trim()
    const bytes = Buffer.byteLength(text, 'utf-8')
    if (bytes <= MAX_TEMPLATE_SHELL_OUTPUT_BYTES) return text
    return `${Buffer.from(text, 'utf-8').subarray(0, MAX_TEMPLATE_SHELL_OUTPUT_BYTES).toString('utf-8')}\n\n... (truncated)`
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
          resolvedPath = join(this.homeDir, filepath.slice(1))
        } else if (!isAbsolute(filepath)) {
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
