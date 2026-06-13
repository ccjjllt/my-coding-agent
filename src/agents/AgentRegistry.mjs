// ============================================================
// AgentRegistry ?代理注册?// 管理代理注册、查找、列表、切?// ============================================================

import { EventEmitter } from 'events'
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'

/**
 * 代理模式
 * @enum {string}
 */
export const AgentMode = {
  PRIMARY: 'primary',
  SUBAGENT: 'subagent',
  ALL: 'all',
}

/**
 * 代理定义
 * @typedef {Object} AgentDef
 * @property {string} name - 代理名称
 * @property {string} description - 代理描述
 * @property {string} mode - 代理模式 (primary/subagent/all)
 * @property {string} [model] - 模型覆盖
 * @property {number} [temperature] - 温度
 * @property {number} [topP] - Top P
 * @property {number} [steps] - 最大步
   * @property {string} [prompt] - 系统提示
   * @property {Object} [tools] - 工具配置
 * @property {Object} [permission] - 权限配置
 * @property {string} [color] - 显示颜色
 * @property {boolean} [hidden] - 是否隐藏
 * @property {boolean} [disable] - 是否禁用
 * @property {string} [source] - 来源 (builtin/config/markdown)
 */

/**
 * 代理注册
   * - 管理所有代
   * - 支持代理切换
 * - 支持代理搜索
 */
export class AgentRegistry extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, AgentDef>} 代理映射 */
    this.agents = new Map()
    /** @type {string|null} 当前代理 */
    this.currentAgent = null
  }

  /**
   * 注册代理
   * @param {AgentDef} agent - 代理定义
   */
  register(agent) {
    assertSafeExtensionName(agent?.name, 'Agent name')
    if (this.agents.has(agent.name)) {
      throw new Error(`Agent "${agent.name}" already exists`)
    }
    this.agents.set(agent.name, agent)
    this.emit('registered', { name: agent.name })
  }

  /**
   * 批量注册代理
   * @param {AgentDef[]} agents - 代理列表
   */
  registerAll(agents) {
    for (const agent of agents) {
      this.register(agent)
    }
  }

  /**
   * 获取代理
   * @param {string} name - 代理名称
   * @returns {AgentDef|undefined}
   */
  get(name) {
    return this.agents.get(name)
  }

  /**
   * 检查代理是否存
   * @param {string} name - 代理名称
   * @returns {boolean}
   */
  has(name) {
    return this.agents.has(name)
  }

  /**
   * 删除代理
   * @param {string} name - 代理名称
   */
  unregister(name) {
    this.agents.delete(name)
    this.emit('unregistered', { name })
  }

  /**
   * 列出所有代
   * @param {object} [filter] - 过滤条件
   * @param {string} [filter.mode] - 按模式过
   * @param {boolean} [filter.includeHidden] - 是否包含隐藏代理
   * @returns {AgentDef[]}
   */
  list(filter = {}) {
    let agents = Array.from(this.agents.values())

    if (filter.mode) {
      agents = agents.filter(a =>
        a.mode === filter.mode || a.mode === AgentMode.ALL
      )
    }

    if (!filter.includeHidden) {
      agents = agents.filter(a => !a.hidden)
    }

    return agents
  }

  /**
   * 列出主代
   * @returns {AgentDef[]}
   */
  listPrimary() {
    return this.list({ mode: AgentMode.PRIMARY })
  }

  /**
   * 列出子代
   * @returns {AgentDef[]}
   */
  listSubagents() {
    return this.list({ mode: AgentMode.SUBAGENT })
  }

  /**
   * 搜索代理
   * @param {string} query - 搜索关键
   * @returns {AgentDef[]}
   */
  search(query) {
    const lower = query.toLowerCase()
    return this.list().filter(a =>
      a.name.toLowerCase().includes(lower) ||
      (a.description && a.description.toLowerCase().includes(lower))
    )
  }

  /**
   * 设置当前代理
   * @param {string} name - 代理名称
   * @returns {boolean} 是否成功
   */
  setCurrent(name) {
    const agent = this.agents.get(name)
    if (!agent) return false

    const prev = this.currentAgent
    this.currentAgent = name
    this.emit('agentChange', { from: prev, to: name, agent })
    return true
  }

  /**
   * 获取当前代理
   * @returns {AgentDef|undefined}
   */
  getCurrent() {
    return this.currentAgent ? this.agents.get(this.currentAgent) : undefined
  }

  /**
   * 获取当前代理名称
   * @returns {string|null}
   */
  getCurrentName() {
    return this.currentAgent
  }

  /**
   * 切换到下一个主代理
   * @returns {string|null} 切换后的代理名称
   */
  switchNext() {
    const primaries = this.listPrimary()
    if (primaries.length === 0) return null

    const currentIdx = primaries.findIndex(a => a.name === this.currentAgent)
    const nextIdx = (currentIdx + 1) % primaries.length
    const next = primaries[nextIdx]

    this.setCurrent(next.name)
    return next.name
  }

  /**
   * 获取默认代理
   * @returns {AgentDef|undefined}
   */
  getDefault() {
    // 优先返回 build
    const build = this.agents.get('build')
    if (build) return build

    // 返回第一个主代理
    const primaries = this.listPrimary()
    return primaries[0]
  }

  /**
   * 获取代理颜色
   * @param {string} name - 代理名称
   * @returns {string}
   */
  getColor(name) {
    const agent = this.agents.get(name)
    return agent?.color || '#888888'
  }

  /**
   * 获取状态摘
   * @returns {object}
   */
  getStatus() {
    return {
      total: this.agents.size,
      primary: this.listPrimary().length,
      subagent: this.listSubagents().length,
      current: this.currentAgent,
    }
  }
}

// 单例
let _instance = null

/**
 * 获取代理注册表单? */
export function getAgentRegistry() {
  if (!_instance) {
    _instance = new AgentRegistry()
  }
  return _instance
}

/**
 * 重置代理注册表（用于测试? */
export function resetAgentRegistry() {
  _instance = null
}
