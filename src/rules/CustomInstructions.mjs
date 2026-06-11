// ============================================================
// CustomInstructions �?自定义指令加载器
// 从配置文件加载自定义指令，支持远�?URL
// ============================================================

import { readFile, stat } from 'fs/promises'
import { join, resolve, isAbsolute } from 'path'
import { homedir } from 'os'

/**
 * 自定义指令加载器
 * - 从配�?instructions 字段加载
 * - 支持本地文件和远�?URL
 * - 支持 glob 模式
 */
export class CustomInstructions {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'cc')
    this.timeout = options.timeout || 5000
  }

  /**
   * 加载所有自定义指令
   * @param {string[]} instructions - 指令列表（路径或 URL�?   * @returns {Promise<{ content: string[], paths: string[] }>}
   */
  async loadAll(instructions) {
    if (!instructions || !Array.isArray(instructions)) {
      return { content: [], paths: [] }
    }

    const content = []
    const paths = []

    for (const instruction of instructions) {
      try {
        if (instruction.startsWith('http://') || instruction.startsWith('https://')) {
          // 远程 URL
          const remoteContent = await this.loadRemote(instruction)
          if (remoteContent) {
            content.push(`Instructions from: ${instruction}\n${remoteContent}`)
            paths.push(instruction)
          }
        } else {
          // 本地文件
          const localContent = await this.loadLocal(instruction)
          if (localContent) {
            content.push(localContent.content)
            paths.push(localContent.path)
          }
        }
      } catch (err) {
        console.warn(`Failed to load instruction "${instruction}": ${err.message}`)
      }
    }

    return { content, paths }
  }

  /**
   * 加载本地指令文件
   * @param {string} instruction - 文件路径�?glob 模式
   * @returns {Promise<{ content: string, path: string }|null>}
   */
  async loadLocal(instruction) {
    // 处理 ~ 开头的路径
    let resolvedInstruction = instruction
    if (instruction.startsWith('~/')) {
      resolvedInstruction = join(homedir(), instruction.slice(2))
    }

    // 处理相对路径
    if (!isAbsolute(resolvedInstruction)) {
      resolvedInstruction = join(this.cwd, resolvedInstruction)
    }

    // 检查是否是 glob 模式
    if (resolvedInstruction.includes('*') || resolvedInstruction.includes('?')) {
      return this._loadGlob(resolvedInstruction)
    }

    // 加载单个文件
    try {
      await stat(resolvedInstruction)
      const content = await readFile(resolvedInstruction, 'utf-8')
      if (content.trim()) {
        return { content: `Instructions from: ${resolvedInstruction}\n${content}`, path: resolvedInstruction }
      }
    } catch {
      // 文件不存�?    }

    return null
  }

  /**
   * 加载远程指令
   * @param {string} url - URL
   * @returns {Promise<string|null>}
   */
  async loadRemote(url) {
    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), this.timeout)

      const response = await fetch(url, { signal: controller.signal })
      clearTimeout(timeoutId)

      if (!response.ok) {
        console.warn(`Failed to fetch remote instruction: ${response.status}`)
        return null
      }

      return await response.text()
    } catch (err) {
      if (err.name === 'AbortError') {
        console.warn(`Timeout fetching remote instruction: ${url}`)
      } else {
        console.warn(`Failed to fetch remote instruction: ${err.message}`)
      }
      return null
    }
  }

  /**
   * 加载 glob 模式匹配的文�?   * @private
   */
  async _loadGlob(pattern) {
    // 简化的 glob 实现
    // 实际项目中应使用 glob �?    const dir = dirname(pattern)
    const filePattern = basename(pattern)

    try {
      const files = await readdir(dir)
      const matchingFiles = files.filter(file => {
        if (filePattern === '*') return true
        if (filePattern.includes('*')) {
          const regex = new RegExp('^' + filePattern.replace(/\*/g, '.*') + '$')
          return regex.test(file)
        }
        return file === filePattern
      })

      if (matchingFiles.length === 0) return null

      // 加载第一个匹配的文件
      const filepath = join(dir, matchingFiles[0])
      const content = await readFile(filepath, 'utf-8')
      return { content: `Instructions from: ${filepath}\n${content}`, path: filepath }
    } catch {
      return null
    }
  }

  /**
   * 从配置加载指�?   * @param {object} config - 配置对象
   * @returns {Promise<{ content: string[], paths: string[] }>}
   */
  async loadFromConfig(config) {
    if (!config?.instructions) {
      return { content: [], paths: [] }
    }
    return this.loadAll(config.instructions)
  }
}

// 辅助函数
function basename(path) {
  const parts = path.split('/')
  return parts[parts.length - 1]
}

function dirname(path) {
  const parts = path.split('/')
  parts.pop()
  return parts.join('/') || '.'
}
