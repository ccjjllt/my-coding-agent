// ============================================================
// Plugin �?插件系统
//
// 功能�?// - 插件加载（本地目�?+ npm 包）
// - Hook 系统（pre/post 执行钩子�?// - 插件生命周期管理
// - 插件配置
// ============================================================

import { readFile, readdir, stat, mkdir } from 'fs/promises'
import { join, resolve } from 'path'
import { existsSync } from 'fs'
import { EventEmitter } from 'events'

/**
 * @typedef {Object} Plugin
 * @property {string} name - 插件
   * @property {string} version - 版本
 * @property {string} description - 描述
 * @property {string} author - 作
   * @property {Object} hooks - 钩子函数
 * @property {Object} config - 配置
 * @property {string} path - 插件路径
 */

/**
 * @typedef {Object} HookContext
 * @property {string} hookName - 钩子
   * @property {Object} data - 钩子数据
 * @property {Function} next - 调用下一个钩
   * @property {Function} abort - 中止执行
 */

/**
 * 可用的钩子名
 */
export const HOOK_NAMES = {
  // 消息钩子
  MESSAGE_BEFORE: 'message.before',
  MESSAGE_AFTER: 'message.after',

  // 工具钩子
  TOOL_EXECUTE_BEFORE: 'tool.execute.before',
  TOOL_EXECUTE_AFTER: 'tool.execute.after',

  // Shell 钩子
  SHELL_ENV: 'shell.env',

  // 权限钩子
  PERMISSION_ASK: 'permission.ask',

  // Provider 钩子
  PROVIDER_REQUEST: 'provider.request',
  PROVIDER_RESPONSE: 'provider.response',

  // 会话钩子
  SESSION_START: 'session.start',
  SESSION_END: 'session.end',

  // Agent 钩子
  AGENT_PRE_STOP: 'agent.preStop',
  AGENT_POST_STOP: 'agent.postStop',
}

/**
 * 插件注册�? */
export class PluginRegistry extends EventEmitter {
  constructor() {
    super()
    this.plugins = new Map()
    this.hooks = new Map()
    this.loaded = false
    this._configDir = null
  }

  /**
   * 设置配置目录
   */
  setConfigDir(dir) {
    this._configDir = dir
  }

  /**
   * 加载所有插�?   */
  async load() {
    if (this.loaded) return

    // 初始化钩子存�
    for (const hookName of Object.values(HOOK_NAMES)) {
      this.hooks.set(hookName, [])
    }

    // 1. 加载本地插件
    await this._loadLocalPlugins()

    // 2. 加载项目插件
    await this._loadProjectPlugins()

    this.loaded = true
  }

  /**
   * 注册插件
   */
  async register(plugin) {
    if (this.plugins.has(plugin.name)) {
      console.warn(`[Plugin] Plugin "${plugin.name}" already registered, skipping`)
      return false
    }

    // 验证插件
    if (!plugin.name || !plugin.version) {
      console.error(`[Plugin] Invalid plugin: missing name or version`)
      return false
    }

    // 注册钩子
    if (plugin.hooks) {
      for (const [hookName, handler] of Object.entries(plugin.hooks)) {
        if (this.hooks.has(hookName)) {
          this.hooks.get(hookName).push({
            plugin: plugin.name,
            handler,
            priority: plugin.priority || 0,
          })
          // 按优先级排序
          this.hooks.get(hookName).sort((a, b) => b.priority - a.priority)
        }
      }
    }

    this.plugins.set(plugin.name, plugin)
    this.emit('plugin:registered', plugin)

    return true
  }

  /**
   * 卸载插件
   */
  unregister(pluginName) {
    const plugin = this.plugins.get(pluginName)
    if (!plugin) return false

    // 移除钩子
    for (const [hookName, handlers] of this.hooks) {
      this.hooks.set(
        hookName,
        handlers.filter(h => h.plugin !== pluginName)
      )
    }

    this.plugins.delete(pluginName)
    this.emit('plugin:unregistered', plugin)

    return true
  }

  /**
   * 执行钩子
   */
  async executeHook(hookName, data, context = {}) {
    const handlers = this.hooks.get(hookName) || []
    if (handlers.length === 0) return data

    let result = data
    let aborted = false

    const hookContext = {
      hookName,
      data: result,
      abort: () => { aborted = true },
      plugin: null,
    }

    for (const { plugin, handler } of handlers) {
      if (aborted) break

      hookContext.plugin = plugin
      hookContext.data = result

      try {
        const newResult = await handler(hookContext, context)
        if (newResult !== undefined) {
          result = newResult
        }
      } catch (err) {
        console.error(`[Plugin] Hook "${hookName}" failed in plugin "${plugin}":`, err.message)
      }
    }

    return result
  }

  /**
   * 获取插件列表
   */
  list() {
    return Array.from(this.plugins.values())
  }

  /**
   * 获取插件配置
   */
  getConfig(pluginName) {
    const plugin = this.plugins.get(pluginName)
    return plugin?.config || null
  }

  /**
   * 更新插件配置
   */
  async updateConfig(pluginName, config) {
    const plugin = this.plugins.get(pluginName)
    if (!plugin) return false

    plugin.config = { ...plugin.config, ...config }
    this.emit('plugin:configUpdated', plugin)

    return true
  }

  // ================================================================
  // 内部：插件加�?  // ================================================================

  async _loadLocalPlugins() {
    if (!this._configDir) return

    const pluginsDir = join(this._configDir, 'plugins')
    if (!existsSync(pluginsDir)) return

    const entries = await readdir(pluginsDir)
    for (const entry of entries) {
      const pluginDir = join(pluginsDir, entry)
      const s = await stat(pluginDir)
      if (!s.isDirectory()) continue

      try {
        const pluginJson = join(pluginDir, 'plugin.json')
        if (!existsSync(pluginJson)) continue

        const content = await readFile(pluginJson, 'utf-8')
        const manifest = JSON.parse(content)

        // 加载插件入口
        const entryFile = manifest.main || 'index.mjs'
        const entryPath = join(pluginDir, entryFile)

        if (existsSync(entryPath)) {
          const module = await import(entryPath)
          const plugin = {
            ...manifest,
            hooks: module.hooks || {},
            path: pluginDir,
            config: manifest.config || {},
          }
          await this.register(plugin)
        }
      } catch (err) {
        console.error(`[Plugin] Failed to load plugin "${entry}":`, err.message)
      }
    }
  }

  async _loadProjectPlugins() {
    const projectPluginsDir = join(this.cwd || process.cwd(), '.cc', 'plugins')
    if (!existsSync(projectPluginsDir)) return

    const entries = await readdir(projectPluginsDir)
    for (const entry of entries) {
      const pluginDir = join(projectPluginsDir, entry)
      const s = await stat(pluginDir)
      if (!s.isDirectory()) continue

      try {
        const pluginJson = join(pluginDir, 'plugin.json')
        if (!existsSync(pluginJson)) continue

        const content = await readFile(pluginJson, 'utf-8')
        const manifest = JSON.parse(content)

        const entryFile = manifest.main || 'index.mjs'
        const entryPath = join(pluginDir, entryFile)

        if (existsSync(entryPath)) {
          const module = await import(entryPath)
          const plugin = {
            ...manifest,
            hooks: module.hooks || {},
            path: pluginDir,
            config: manifest.config || {},
          }
          await this.register(plugin)
        }
      } catch (err) {
        console.error(`[Plugin] Failed to load project plugin "${entry}":`, err.message)
      }
    }
  }
}

// ============================================================
// 单例导出
// ============================================================

let _instance = null

export function getPluginRegistry() {
  if (!_instance) {
    _instance = new PluginRegistry()
  }
  return _instance
}

export function resetPluginRegistry() {
  _instance = null
}
