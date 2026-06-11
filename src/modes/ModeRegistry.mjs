// ============================================================
// ModeRegistry �?工作模式注册�?// 定义 Build/Plan/Compose 模式的权限和工具限制
// ============================================================

/**
 * 工具权限级别
 * @enum {string}
 */
export const ToolPermission = {
  ALLOW: 'allow',     // 允许执行
  DENY: 'deny',       // 禁止执行
  ASK: 'ask',         // 需要确�?  READONLY: 'readonly', // 只读（特殊：plan 模式下允许编辑计划文件）
}

/**
 * 工作模式定义
 * @typedef {Object} ModeDefinition
 * @property {string} name - 模式名称
 * @property {string} description - 模式描述
 * @property {string} color - 显示颜色
 * @property {string} icon - 显示图标
 * @property {Object} toolPermissions - 工具权限规则
 * @property {Object} permissionOverrides - 权限模式覆盖
 * @property {string[]} disabledTools - 禁用的工具列�? * @property {string[]} enabledTools - 启用的工具列表（白名单模式）
 * @property {boolean} isPrimary - 是否为初级模式（可被用户直接选择�? * @property {boolean} isSubagent - 是否为子代理模式
 * @property {string[]} skills - Compose 模式下的可用技�? */

/**
 * 内置模式定义
 */
const BUILTIN_MODES = {
  build: {
    name: 'build',
    description: '默认模式，拥有完整工具权限，用于通用开发工�?,
    color: '#fb8147',  // 橙色
    icon: '🔨',
    toolPermissions: {},
    permissionOverrides: {
      question: 'allow',
      plan_enter: 'allow',
    },
    disabledTools: [],
    enabledTools: [],
    isPrimary: true,
    isSubagent: false,
    skills: [],
  },

  plan: {
    name: 'plan',
    description: '规划模式，只读分析，禁止修改文件',
    color: '#c7e2a8',  // 浅绿�?    icon: '📋',
    toolPermissions: {
      FileWrite: ToolPermission.DENY,
      FileEdit: ToolPermission.DENY,
      NotebookEdit: ToolPermission.DENY,
      Bash: ToolPermission.DENY,
    },
    permissionOverrides: {
      question: 'allow',
      plan_exit: 'allow',
      edit: {
        '*': 'deny',
        '*.md': ToolPermission.READONLY,  // 允许编辑计划文件
      },
    },
    disabledTools: ['FileWrite', 'FileEdit', 'NotebookEdit', 'Bash'],
    enabledTools: [],
    isPrimary: true,
    isSubagent: false,
    skills: [],
  },

  compose: {
    name: 'compose',
    description: '组合模式，通过内置技能编排工作流',
    color: '#a7a3d8',  // 紫色
    icon: '🎵',
    toolPermissions: {},
    permissionOverrides: {
      question: 'allow',
      skill: 'allow',
    },
    disabledTools: [],
    enabledTools: [],
    isPrimary: true,
    isSubagent: false,
    skills: [
      'compose:tdd',        // 测试驱动开�?      'compose:debug',      // 系统化调�?      'compose:verify',     // 完成前验�?      'compose:brainstorm', // 头脑风暴
      'compose:plan',       // 撰写计划
      'compose:execute',    // 执行计划
      'compose:parallel',   // 并行代理
      'compose:review',     // 代码审查
      'compose:feedback',   // 审查反馈
      'compose:worktree',   // git worktree
      'compose:merge',      // 合并分支
      'compose:subagent',   // 子代理开�?      'compose:new-skill',  // 编写新技�?    ],
  },

  // 子代理模�?  general: {
    name: 'general',
    description: '通用子代理，用于研究复杂问题和执行多步任�?,
    color: '#aac4e1',  // 浅蓝�?    icon: '🤖',
    toolPermissions: {},
    permissionOverrides: {
      change_directory: 'deny',
    },
    disabledTools: [],
    enabledTools: [],
    isPrimary: false,
    isSubagent: true,
    skills: [],
  },

  explore: {
    name: 'explore',
    description: '探索子代理，专注于代码库探索和搜�?,
    color: '#f5c9b0',  // 浅橙�?    icon: '🔍',
    toolPermissions: {
      // 默认全部禁止，白名单模式
      '*': ToolPermission.DENY,
      Grep: ToolPermission.ALLOW,
      Glob: ToolPermission.ALLOW,
      Bash: ToolPermission.ALLOW,
      WebFetch: ToolPermission.ALLOW,
      WebSearch: ToolPermission.ALLOW,
      FileRead: ToolPermission.ALLOW,
    },
    permissionOverrides: {
      '*': 'deny',
      grep: 'allow',
      glob: 'allow',
      list: 'allow',
      bash: 'allow',
      webfetch: 'allow',
      websearch: 'allow',
      read: 'allow',
    },
    disabledTools: [],
    enabledTools: ['Grep', 'Glob', 'Bash', 'WebFetch', 'WebSearch', 'FileRead'],
    isPrimary: false,
    isSubagent: true,
    skills: [],
  },
}

/**
 * 模式注册�? * - 管理所有工作模�? * - 提供模式查询和切�? * - 支持自定义模�? */
export class ModeRegistry {
  constructor() {
    /** @type {Map<string, ModeDefinition>} */
    this.modes = new Map()
    this._registerBuiltin()
  }

  /**
   * 注册内置模式
   */
  _registerBuiltin() {
    for (const [name, def] of Object.entries(BUILTIN_MODES)) {
      this.modes.set(name, { ...def })
    }
  }

  /**
   * 注册自定义模�?   */
  register(name, definition) {
    if (this.modes.has(name)) {
      throw new Error(`Mode "${name}" already exists`)
    }
    this.modes.set(name, {
      name,
      description: definition.description || '',
      color: definition.color || '#888888',
      icon: definition.icon || '⚙️',
      toolPermissions: definition.toolPermissions || {},
      permissionOverrides: definition.permissionOverrides || {},
      disabledTools: definition.disabledTools || [],
      enabledTools: definition.enabledTools || [],
      isPrimary: definition.isPrimary ?? false,
      isSubagent: definition.isSubagent ?? false,
      skills: definition.skills || [],
    })
  }

  /**
   * 获取模式定义
   */
  get(name) {
    return this.modes.get(name)
  }

  /**
   * 列出所有模�?   */
  list() {
    return Array.from(this.modes.values())
  }

  /**
   * 列出初级模式（用户可选择�?   */
  listPrimary() {
    return this.list().filter(m => m.isPrimary)
  }

  /**
   * 列出子代理模�?   */
  listSubagents() {
    return this.list().filter(m => m.isSubagent)
  }

  /**
   * 检查工具在指定模式下是否允�?   * @param {string} modeName - 模式名称
   * @param {string} toolName - 工具名称
   * @returns {string} 权限级别 (allow/deny/ask/readonly)
   */
  checkToolPermission(modeName, toolName) {
    const mode = this.modes.get(modeName)
    if (!mode) return ToolPermission.DENY

    // 检查工具权限规�?    const rule = mode.toolPermissions[toolName]
    if (rule) return rule

    // 检查通配�?    const wildcard = mode.toolPermissions['*']
    if (wildcard) return wildcard

    // 默认允许
    return ToolPermission.ALLOW
  }

  /**
   * 检查工具是否被禁用
   */
  isToolDisabled(modeName, toolName) {
    const mode = this.modes.get(modeName)
    if (!mode) return true
    return mode.disabledTools.includes(toolName)
  }

  /**
   * 检查工具是否在白名单中
   */
  isToolAllowlisted(modeName, toolName) {
    const mode = this.modes.get(modeName)
    if (!mode) return false
    if (mode.enabledTools.length === 0) return true  // 无白名单 = 全部允许
    return mode.enabledTools.includes(toolName)
  }

  /**
   * 获取模式的权限覆�?   */
  getPermissionOverrides(modeName) {
    const mode = this.modes.get(modeName)
    return mode?.permissionOverrides || {}
  }

  /**
   * 获取模式的可用技�?   */
  getSkills(modeName) {
    const mode = this.modes.get(modeName)
    return mode?.skills || []
  }

  /**
   * 获取下一个初级模式（用于 Tab 切换�?   */
  getNextPrimary(currentMode) {
    const primaries = this.listPrimary()
    if (primaries.length === 0) return null
    const idx = primaries.findIndex(m => m.name === currentMode)
    return primaries[(idx + 1) % primaries.length]
  }
}

// 单例
let _instance = null

/**
 * 获取模式注册表单�? */
export function getModeRegistry() {
  if (!_instance) {
    _instance = new ModeRegistry()
  }
  return _instance
}
