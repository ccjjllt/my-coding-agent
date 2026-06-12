// ============================================================
// CustomToolLoader �?自定义工具加载器
// �?.cc/tools/ 目录加载自定义工�?// ============================================================

import { readdir, readFile, stat } from 'fs/promises'
import { join, extname, basename, resolve } from 'path'
import { pathToFileURL } from 'url'
import { homedir } from 'os'
import { schema, fromJSONSchema, validateToolInput } from './ToolSchema.mjs'

/**
 * 自定义工具定
   * @typedef {Object} CustomToolDef
 * @property {string} name - 工具名称
 * @property {string} description - 工具描述
 * @property {object} inputSchema - 输入 Schema
 * @property {Function} handler - 工具处理函数
 * @property {string} source - 来源路径
 * @property {string} [category] - 工具分类
 */

/**
 * 创建自定义工
   * @param {object} def - 工具定义
 * @returns {CustomToolDef}
 */
export function createTool(def) {
  if (!def.description) throw new Error('Tool must have a description')
  if (!def.execute) throw new Error('Tool must have an execute function')

  return {
    name: def.name || 'unnamed',
    description: def.description,
    inputSchema: def.args || {},
    handler: def.execute,
    source: def.source || 'custom',
    category: def.category || 'custom',
  }
}

/**
 * 自定义工具加载器
 * - 从目录加载工具文
   * - 解析工具定义
 * - 验证工具输入
 */
export class CustomToolLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'mimocode')
    this.legacyGlobalDir = options.legacyGlobalDir || join(homedir(), '.config', 'cc')
    this.tools = new Map()
  }

  /**
   * 加载所有自定义工具
   * @returns {Promise<Map<string, CustomToolDef>>} 工具映射
   */
  async loadAll() {
    const tools = new Map()

    // 1. 加载全局工具
    for (const dir of [join(this.legacyGlobalDir, 'tools'), join(this.globalDir, 'tools')]) {
      const globalTools = await this.loadFromDirectory(dir)
      for (const [name, tool] of globalTools) {
        tools.set(name, tool)
      }
    }

    // 2. 加载项目工具
    for (const dir of [join(this.cwd, '.cc', 'tools'), join(this.cwd, '.mimocode', 'tools')]) {
      const projectTools = await this.loadFromDirectory(dir)
      for (const [name, tool] of projectTools) {
        tools.set(name, tool) // 项目工具覆盖全局工具
      }
    }

    // 3. 合并运行期注册的工具
    for (const [name, tool] of this.tools) {
      tools.set(name, tool)
    }

    return tools
  }

  /**
   * 从目录加载工
   * @param {string} dir - 目录路径
   * @returns {Promise<Map<string, CustomToolDef>>} 工具映射
   */
  /**
   * 注册运行期自定义工具
   */
  register(name, handler, options = {}) {
    if (this.tools.has(name)) {
      throw new Error(`Tool "${name}" already registered`)
    }
    const tool = {
      name,
      description: options.description || `Custom tool: ${name}`,
      inputSchema: options.inputSchema || options.args || {},
      handler,
      source: options.source || 'runtime',
      category: options.category || 'custom',
    }
    this.tools.set(name, tool)
    return tool
  }

  unregister(name) {
    return this.tools.delete(name)
  }

  has(name) {
    return this.tools.has(name)
  }

  toToolDefs() {
    return Array.from(this.tools.values()).map(tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema || {},
      category: tool.category || 'custom',
      searchHint: tool.searchHint || tool.description || tool.name,
      isReadOnly: () => false,
      isDestructive: () => false,
      isConcurrencySafe: () => false,
      call: async (input, context = {}) => {
        const result = await tool.handler(input, context)
        return typeof result === 'object' && result && 'output' in result
          ? result
          : { output: String(result) }
      },
    }))
  }

  loadFromConfig(config = []) {
    for (const item of config) {
      if (!item || item.type !== 'custom') continue
      this.register(item.name, item.handler, item)
    }
    return this
  }

  async loadFromDirectory(dir) {
    const tools = new Map()

    try {
      await stat(dir)
    } catch {
      return tools
    }

    try {
      const files = await readdir(dir)
      for (const file of files) {
        const ext = extname(file)
        if (ext !== '.js' && ext !== '.mjs' && ext !== '.ts') continue

        const filepath = join(dir, file)
        const name = basename(file, ext)

        try {
          const loaded = await this.loadTool(filepath, name)
          for (const tool of Array.isArray(loaded) ? loaded : [loaded]) {
            if (tool) tools.set(tool.name, tool)
          }
        } catch (err) {
          console.warn(`Failed to load tool "${name}": ${err.message}`)
        }
      }
    } catch (err) {
      console.warn(`Failed to read directory ${dir}: ${err.message}`)
    }

    return tools
  }

  /**
   * 加载单个工具文件
   * @param {string} filepath - 文件路径
   * @param {string} defaultName - 默认工具名称
   * @returns {Promise<CustomToolDef|null>}
   */
  async loadTool(filepath, defaultName) {
    try {
      // 转换�?file:// URL 以兼�?Windows
      const fileUrl = pathToFileURL(resolve(filepath)).href

      // 动态导入模�
      const mod = await import(fileUrl)

      // 默认导出
      if (mod.default) {
        return this._processToolExport(mod.default, defaultName, filepath)
      }

      // 命名导出（多工具�
      const tools = []
      for (const [exportName, exportValue] of Object.entries(mod)) {
        if (exportName.startsWith('_')) continue // 跳过私有导出
        if (typeof exportValue !== 'object' && typeof exportValue !== 'function') continue

        const toolName = `${defaultName}_${exportName}`
        const tool = this._processToolExport(exportValue, toolName, filepath)
        if (tool) {
          tools.push(tool)
        }
      }

      return tools.length === 1 ? tools[0] : tools
    } catch (err) {
      throw new Error(`Failed to load tool from ${filepath}: ${err.message}`)
    }
  }

  /**
   * 处理工具导出
   * @private
   */
  _processToolExport(exportValue, name, source) {
    if (typeof exportValue === 'function') {
      // 简单函数导�
      return {
        name,
        description: exportValue.description || `Custom tool: ${name}`,
        inputSchema: {},
        handler: exportValue,
        source,
        category: 'custom',
      }
    }

    if (typeof exportValue === 'object') {
      // 对象导出
      return {
        name: exportValue.name || name,
        description: exportValue.description || `Custom tool: ${name}`,
        inputSchema: exportValue.args || {},
        handler: exportValue.execute || exportValue.handler,
        source,
        category: exportValue.category || 'custom',
      }
    }

    return null
  }

  /**
   * 验证工具输入
   * @param {CustomToolDef} tool - 工具定义
   * @param {object} input - 输入
   * @returns {{ valid: boolean, data?: object, errors?: string[] }}
   */
  validateInput(tool, input) {
    return validateToolInput(tool.inputSchema, input)
  }

  /**
   * 执行工具
   * @param {CustomToolDef} tool - 工具定义
   * @param {object} input - 输入
   * @param {object} context - 上下
   * @returns {Promise<{ output: string, isError?: boolean }>}
   */
  async execute(tool, input, context = {}) {
    // 验证输入
    const validation = this.validateInput(tool, input)
    if (!validation.valid) {
      return {
        output: `Validation error: ${validation.errors.join(', ')}`,
        isError: true,
      }
    }

    try {
      const result = await tool.handler(validation.data, context)
      if (typeof result === 'object' && result && 'output' in result) {
        return result
      }
      return { output: String(result) }
    } catch (err) {
      return {
        output: `Error: ${err.message}`,
        isError: true,
      }
    }
  }
}
