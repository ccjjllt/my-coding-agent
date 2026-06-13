// ============================================================
// ToolRegistry �?工具注册�?// 管理所有工具的注册、查找、过滤、权限集�?// ============================================================

import { EventEmitter } from 'events'
import { assertSafeToolName } from '../utils/extensionNames.mjs'

/**
 * 工具权限级别
 * @enum {string}
 */
export const ToolPermission = {
  ALLOW: 'allow',
  DENY: 'deny',
  ASK: 'ask',
}

/**
 * 工具定义
 * @typedef {Object} ToolDef
 * @property {string} name - 工具名称
 * @property {string} description - 工具描述
 * @property {Object} inputSchema - JSON Schema 输入定义
 * @property {Function} call - 执行函数
 * @property {string} [category] - 工具分类
 * @property {string} [searchHint] - 搜索提示
 * @property {boolean} [shouldDefer] - 是否延迟加载
 * @property {boolean} [isEnabled] - 是否启用
 * @property {Function} [isReadOnly] - 是否只读
 * @property {Function} [isDestructive] - 是否破坏
   * @property {Function} [isConcurrencySafe] - 是否可并
   * @property {Function} [checkPermission] - 权限检
   * @property {Function} [validateInput] - 输入验证
 * @property {Function} [renderToolUseMessage] - 渲染调用描述
 * @property {Function} [renderToolResultMessage] - 渲染结果摘要
 * @property {Function} [renderToolUseErrorMessage] - 渲染错误信息
 */

/**
 * 工具注册
   * - 管理所有工
   * - 支持权限过滤
 * - 支持工具搜索
 */
export class ToolRegistry extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, ToolDef>} */
    this.tools = new Map()
    /** @type {Map<string, string>} 别名映射 */
    this.aliases = new Map()
    /** @type {Map<string, ToolPermission>} 权限规则 */
    this.permissionRules = new Map()
  }

  /**
   * 注册工具
   */
  register(tool) {
    assertSafeToolName(tool?.name, 'Tool name')
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" already registered`)
    }

    // 填充默认�
    const fullTool = {
      category: 'other',
      searchHint: '',
      shouldDefer: false,
      isEnabled: () => true,
      isReadOnly: () => false,
      isDestructive: () => false,
      isConcurrencySafe: () => false,
      checkPermission: async () => ({ allowed: true }),
      validateInput: async () => ({ valid: true }),
      renderToolUseMessage: (input) => this._defaultRenderUse(tool.name, input),
      renderToolResultMessage: (output) => this._defaultRenderResult(output),
      renderToolUseErrorMessage: (output) => this._defaultRenderError(output),
      ...tool,
    }

    this.tools.set(tool.name, fullTool)
    this.emit('registered', { name: tool.name })
    return this
  }

  /**
   * 注册别名
   */
  alias(name, aliasName) {
    assertSafeToolName(name, 'Tool name')
    assertSafeToolName(aliasName, 'Tool alias')
    this.aliases.set(aliasName, name)
    return this
  }

  /**
   * 批量注册工具
   */
  registerAll(tools) {
    for (const tool of tools) {
      this.register(tool)
    }
    return this
  }

  /**
   * 获取工具
   */
  get(name) {
    // 先查别名
    const realName = this.aliases.get(name) || name
    return this.tools.get(realName)
  }

  /**
   * 检查工具是否存�?   */
  has(name) {
    const realName = this.aliases.get(name) || name
    return this.tools.has(realName)
  }

  /**
   * 列出所有工�?   */
  list() {
    return Array.from(this.tools.values())
  }

  /**
   * 列出所有启用的工具
   */
  listEnabled() {
    return this.list().filter(t => t.isEnabled())
  }

  /**
   * 按分类列出工�?   */
  listByCategory() {
    const categories = {}
    for (const tool of this.tools.values()) {
      const cat = tool.category || 'other'
      if (!categories[cat]) categories[cat] = []
      categories[cat].push(tool)
    }
    return categories
  }

  /**
   * 搜索工具
   */
  search(query) {
    const lower = query.toLowerCase()
    return this.list().filter(tool => {
      if (tool.name.toLowerCase().includes(lower)) return true
      if (tool.description.toLowerCase().includes(lower)) return true
      if (tool.searchHint?.toLowerCase().includes(lower)) return true
      return false
    })
  }

  /**
   * 设置权限规则
   */
  setPermission(toolName, permission) {
    this.permissionRules.set(toolName, permission)
  }

  /**
   * 批量设置权限
   */
  setPermissions(rules) {
    for (const [name, perm] of Object.entries(rules)) {
      this.permissionRules.set(name, perm)
    }
  }

  /**
   * 检查工具权�?   */
  checkPermission(toolName, input) {
    const tool = this.get(toolName)
    if (!tool) return { allowed: false, reason: 'Tool not found' }

    // 检查工具是否启�
    if (!tool.isEnabled()) {
      return { allowed: false, reason: 'Tool disabled' }
    }

    // 检查权限规�
    const rule = this.permissionRules.get(toolName)
    if (rule === ToolPermission.DENY) {
      return { allowed: false, reason: 'Denied by permission rule' }
    }
    if (rule === ToolPermission.ALLOW) {
      return { allowed: true, reason: 'Allowed by permission rule' }
    }

    // 检查通配符规�
    for (const [pattern, perm] of this.permissionRules) {
      if (pattern.includes('*') && this._matchPattern(pattern, toolName)) {
        if (perm === ToolPermission.DENY) {
          return { allowed: false, reason: `Denied by pattern: ${pattern}` }
        }
        if (perm === ToolPermission.ALLOW) {
          return { allowed: true, reason: `Allowed by pattern: ${pattern}` }
        }
      }
    }

    // 工具自身的权限检�
    return tool.checkPermission(input)
  }

  /**
   * 获取过滤后的工具列表（根据权限）
   */
  getFiltered(permissionRules) {
    const tempRules = new Map(this.permissionRules)
    if (permissionRules) {
      for (const [name, perm] of Object.entries(permissionRules)) {
        tempRules.set(name, perm)
      }
    }

    return this.listEnabled().filter(tool => {
      const rule = tempRules.get(tool.name)
      if (rule === ToolPermission.DENY) return false

      // 检查通配�
      for (const [pattern, perm] of tempRules) {
        if (pattern.includes('*') && this._matchPattern(pattern, tool.name)) {
          if (perm === ToolPermission.DENY) return false
        }
      }

      return true
    })
  }

  /**
   * 获取工具�?API 格式定义（用�?LLM�?   */
  toApiFormat(tools) {
    const list = tools || this.listEnabled()
    return list.map(tool => {
      assertSafeToolName(tool?.name, 'Tool name')
      return {
        name: tool.name,
        description: typeof tool.description === 'function'
          ? tool.description({}, {})
          : tool.description,
        input_schema: tool.inputSchema,
      }
    })
  }

  /**
   * 执行工具
   */
  async execute(toolName, input, context) {
    const tool = this.get(toolName)
    if (!tool) {
      throw new Error(`Tool "${toolName}" not found`)
    }

    // 权限检�
    const perm = this.checkPermission(toolName, input)
    if (!perm.allowed) {
      throw new Error(`Permission denied: ${perm.reason || 'No reason provided'}`)
    }

    // 输入验证
    const validation = await tool.validateInput(input, context)
    if (!validation.valid) {
      throw new Error(`Invalid input: ${validation.message || 'Validation failed'}`)
    }

    // 执行
    this.emit('executing', { name: toolName, input })
    try {
      const result = await tool.call(input, context)
      this.emit('executed', { name: toolName, result })
      return result
    } catch (error) {
      this.emit('error', { name: toolName, error })
      throw error
    }
  }

  /**
   * 通配符匹�?   */
  _matchPattern(pattern, name) {
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$')
    return regex.test(name)
  }

  /**
   * 默认渲染工具调用
   */
  _defaultRenderUse(name, input) {
    if (!input) return name
    const preview = JSON.stringify(input).slice(0, 60)
    return `${name}(${preview})`
  }

  /**
   * 默认渲染结果
   */
  _defaultRenderResult(output) {
    const str = String(output)
    return str.length > 200 ? str.slice(0, 197) + '...' : str
  }

  /**
   * 默认渲染错误
   */
  _defaultRenderError(output) {
    const str = String(output)
    return str.length > 300 ? str.slice(0, 297) + '...' : str
  }
}

// 单例
let _instance = null

/**
 * 获取工具注册表单�? */
export function getToolRegistry() {
  if (!_instance) {
    _instance = new ToolRegistry()
  }
  return _instance
}

/**
 * 重置工具注册表（用于测试�? */
export function resetToolRegistry() {
  _instance = null
}
