import { readFile, readdir, stat } from 'fs/promises'
import { existsSync } from 'fs'
import { EventEmitter } from 'events'
import { isAbsolute, join, relative, resolve } from 'path'
import { pathToFileURL } from 'url'
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'

export const HOOK_NAMES = {
  MESSAGE_BEFORE: 'message.before',
  MESSAGE_AFTER: 'message.after',
  TOOL_EXECUTE_BEFORE: 'tool.execute.before',
  TOOL_EXECUTE_AFTER: 'tool.execute.after',
  SHELL_ENV: 'shell.env',
  PERMISSION_ASK: 'permission.ask',
  PROVIDER_REQUEST: 'provider.request',
  PROVIDER_RESPONSE: 'provider.response',
  SESSION_START: 'session.start',
  SESSION_END: 'session.end',
  AGENT_PRE_STOP: 'agent.preStop',
  AGENT_POST_STOP: 'agent.postStop',
}

function isInside(parent, child) {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && rel !== '..' && !isAbsolute(rel))
}

export class PluginRegistry extends EventEmitter {
  constructor(options = {}) {
    super()
    this.plugins = new Map()
    this.hooks = new Map()
    this.loaded = false
    this._configDir = options.configDir || null
    this.cwd = options.cwd
  }

  setConfigDir(dir) {
    this._configDir = dir
  }

  async load() {
    if (this.loaded) return

    for (const hookName of Object.values(HOOK_NAMES)) {
      this.hooks.set(hookName, [])
    }

    await this._loadLocalPlugins()
    await this._loadProjectPlugins()

    this.loaded = true
  }

  async register(plugin) {
    if (!plugin || typeof plugin !== 'object') {
      throw new Error('[Plugin] Invalid plugin: plugin must be an object')
    }
    assertSafeExtensionName(plugin.name, 'Plugin name')
    if (typeof plugin.version !== 'string' || plugin.version.trim() === '') {
      throw new Error(`[Plugin] Invalid plugin "${plugin.name}": version must be a non-empty string`)
    }

    if (this.plugins.has(plugin.name)) {
      console.warn(`[Plugin] Plugin "${plugin.name}" already registered, skipping`)
      return false
    }

    if (plugin.hooks) {
      for (const [hookName, handler] of Object.entries(plugin.hooks)) {
        if (this.hooks.has(hookName)) {
          this.hooks.get(hookName).push({
            plugin: plugin.name,
            handler,
            priority: plugin.priority || 0,
          })
          this.hooks.get(hookName).sort((a, b) => b.priority - a.priority)
        }
      }
    }

    this.plugins.set(plugin.name, plugin)
    this.emit('plugin:registered', plugin)
    return true
  }

  unregister(pluginName) {
    const plugin = this.plugins.get(pluginName)
    if (!plugin) return false

    for (const [hookName, handlers] of this.hooks) {
      this.hooks.set(hookName, handlers.filter(h => h.plugin !== pluginName))
    }

    this.plugins.delete(pluginName)
    this.emit('plugin:unregistered', plugin)
    return true
  }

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
        if (newResult !== undefined) result = newResult
      } catch (err) {
        console.error(`[Plugin] Hook "${hookName}" failed in plugin "${plugin}":`, err.message)
      }
    }

    return result
  }

  list() {
    return Array.from(this.plugins.values())
  }

  getConfig(pluginName) {
    const plugin = this.plugins.get(pluginName)
    return plugin?.config || null
  }

  async updateConfig(pluginName, config) {
    const plugin = this.plugins.get(pluginName)
    if (!plugin) return false

    plugin.config = { ...plugin.config, ...config }
    this.emit('plugin:configUpdated', plugin)
    return true
  }

  async _loadLocalPlugins() {
    if (!this._configDir) return
    await this._loadPluginsFromRoot(join(this._configDir, 'plugins'), 'plugin')
  }

  async _loadProjectPlugins() {
    await this._loadPluginsFromRoot(join(this.cwd || process.cwd(), '.cc', 'plugins'), 'project plugin')
  }

  async _loadPluginsFromRoot(pluginsDir, label) {
    if (!existsSync(pluginsDir)) return

    let entries
    try {
      entries = await readdir(pluginsDir)
    } catch (err) {
      throw new Error(`[Plugin] Failed to list ${label} directory at ${pluginsDir}: ${err.message}`, { cause: err })
    }

    for (const entry of entries) {
      const pluginDir = join(pluginsDir, entry)
      let s
      try {
        s = await stat(pluginDir)
      } catch (err) {
        throw new Error(`[Plugin] Failed to stat ${label} "${entry}" at ${pluginDir}: ${err.message}`, { cause: err })
      }
      if (!s.isDirectory()) continue
      await this._loadPluginFromDirectory({ pluginDir, entry, label })
    }
  }

  async _loadPluginFromDirectory({ pluginDir, entry, label }) {
    const pluginJson = join(pluginDir, 'plugin.json')
    if (!existsSync(pluginJson)) return

    let content
    try {
      content = await readFile(pluginJson, 'utf-8')
    } catch (err) {
      throw new Error(`[Plugin] Failed to read ${label} manifest for "${entry}" at ${pluginJson}: ${err.message}`, { cause: err })
    }

    let manifest
    try {
      manifest = JSON.parse(content)
    } catch (err) {
      throw new Error(`[Plugin] Failed to parse ${label} manifest for "${entry}" at ${pluginJson}: ${err.message}`, { cause: err })
    }

    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new Error(`[Plugin] ${label} manifest for "${entry}" at ${pluginJson} must be an object`)
    }
    assertSafeExtensionName(manifest.name, `Plugin manifest name for "${entry}"`)
    if (manifest.name !== entry) {
      throw new Error(`[Plugin] ${label} manifest name "${manifest.name}" must match directory "${entry}"`)
    }
    if (typeof manifest.version !== 'string' || manifest.version.trim() === '') {
      throw new Error(`[Plugin] ${label} manifest for "${entry}" at ${pluginJson} must define a non-empty version`)
    }

    const entryFile = manifest.main || 'index.mjs'
    if (typeof entryFile !== 'string' || entryFile.trim() === '') {
      throw new Error(`[Plugin] ${label} manifest for "${entry}" at ${pluginJson} has an invalid main field`)
    }

    const pluginRoot = resolve(pluginDir)
    const entryPath = resolve(pluginDir, entryFile)
    if (!isInside(pluginRoot, entryPath)) {
      throw new Error(`[Plugin] Entry file for ${label} "${entry}" escapes plugin directory: ${entryFile}`)
    }
    if (!existsSync(entryPath)) {
      throw new Error(`[Plugin] Entry file for ${label} "${entry}" not found at ${entryPath}`)
    }

    let module
    try {
      module = await import(pathToFileURL(entryPath).href)
    } catch (err) {
      throw new Error(`[Plugin] Failed to import ${label} "${entry}" entry at ${entryPath}: ${err.message}`, { cause: err })
    }

    await this.register({
      ...manifest,
      hooks: module.hooks || {},
      tui: module.tui || manifest.tui || null,
      path: pluginDir,
      config: manifest.config || {},
    })
  }
}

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
