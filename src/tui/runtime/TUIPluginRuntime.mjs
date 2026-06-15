// ============================================================
// TUIPluginRuntime
// Small TUI-facing lifecycle wrapper around the core PluginRegistry.
// It keeps plugin load status observable without letting bad plugins
// take down the whole terminal UI.
// ============================================================

import { PluginRegistry } from '../../plugins/Plugin.mjs'

const MAX_PLUGIN_ROWS = 8
const MAX_ERRORS = 5
const MAX_PLUGIN_SECTIONS = 8
const MAX_PLUGIN_ACTIONS = 16
const SAFE_ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/

function compact(value, max = 120) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max - 3) + '...' : text
}

function errorMessage(error) {
  return compact(error?.message || error || 'Unknown plugin error', 180)
}

function pluginHookCount(plugin) {
  return Object.keys(plugin?.hooks || {}).length
}

function pluginSource(plugin) {
  return plugin?.path ? 'project' : 'runtime'
}

function safeId(value, fallback = 'item') {
  const text = compact(value || fallback, 48).replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-')
  const normalized = text.replace(/^-+|-+$/g, '')
  return SAFE_ID.test(normalized) ? normalized : fallback
}

function normalizeTone(value) {
  return ['text', 'muted', 'info', 'success', 'warning', 'danger'].includes(value) ? value : 'text'
}

function normalizeSidebarSection(pluginName, section) {
  if (!section || typeof section !== 'object') return null
  const id = safeId(section.id || section.title, 'section')
  const title = compact(section.title || section.id || pluginName, 48)
  const rawItems = Array.isArray(section.items) ? section.items : []
  const items = rawItems.slice(0, 12).map(item => ({
    label: compact(item?.label || '', 48),
    value: compact(item?.value ?? '', 120),
    tone: normalizeTone(item?.tone),
  })).filter(item => item.label || item.value)
  if (!title || !items.length) return null
  return {
    id: `plugin-${safeId(pluginName, 'plugin')}-${id}`,
    title,
    items,
  }
}

function normalizeAction(pluginName, action) {
  if (!action || typeof action !== 'object') return null
  const localName = safeId(action.name || action.id, '')
  if (!localName || typeof action.handler !== 'function') return null
  return {
    id: `${safeId(pluginName, 'plugin')}.${localName}`,
    plugin: pluginName,
    name: localName,
    label: compact(action.label || localName, 64),
    description: compact(action.description || '', 160),
    handler: action.handler,
  }
}

function arrayFromMaybe(value) {
  if (!value) return []
  if (Array.isArray(value)) return value
  if (typeof value === 'object') return Object.entries(value).map(([name, item]) => ({ name, ...(item || {}) }))
  return []
}

export function summarizePlugins(registry, state = {}) {
  const plugins = registry?.list?.() || []
  const rows = plugins.map(plugin => ({
    name: String(plugin.name || 'plugin'),
    version: String(plugin.version || ''),
    hooks: pluginHookCount(plugin),
    tui: !!plugin.tui,
    source: pluginSource(plugin),
    path: plugin.path || '',
  }))
  const hookCount = rows.reduce((sum, plugin) => sum + plugin.hooks, 0)
  const errors = Array.isArray(state.errors) ? state.errors.slice(-MAX_ERRORS) : []
  const status = state.loadError ? 'error' : state.loaded ? 'ready' : 'idle'

  return {
    status,
    loaded: !!state.loaded,
    pluginCount: rows.length,
    hookCount,
    sidebarCount: Number(state.sidebarCount || 0),
    actionCount: Number(state.actionCount || 0),
    plugins: rows,
    errors,
    lastEvent: state.lastEvent || (state.loadError ? 'Plugin load failed' : rows.length ? 'Plugins loaded' : 'No plugins loaded'),
  }
}

export function renderPluginRuntimeSummary(summary) {
  const rows = [
    `Plugin runtime: ${summary.status}`,
    `loaded: ${summary.pluginCount} plugin(s), hooks: ${summary.hookCount}, sidebars: ${summary.sidebarCount}, actions: ${summary.actionCount}`,
  ]

  if (summary.plugins.length) {
    rows.push('', 'Plugins:')
    for (const plugin of summary.plugins.slice(0, MAX_PLUGIN_ROWS)) {
      const tui = plugin.tui ? 'tui' : '-'
      rows.push(`${plugin.name.padEnd(22)} ${plugin.version.padEnd(10)} hooks:${String(plugin.hooks).padEnd(3)} ${tui.padEnd(4)} ${plugin.source}`)
    }
    if (summary.plugins.length > MAX_PLUGIN_ROWS) rows.push(`... ${summary.plugins.length - MAX_PLUGIN_ROWS} more plugin(s)`)
  } else {
    rows.push('', 'No plugins loaded.')
  }

  if (summary.errors.length) {
    rows.push('', 'Errors:')
    for (const item of summary.errors) rows.push(`- ${item.message}`)
  }

  return rows.join('\n')
}

export function renderPluginActions(actions = []) {
  if (!actions.length) return 'No plugin actions registered.'
  return [
    'Plugin actions:',
    ...actions.map(action => `${action.id.padEnd(28)} ${action.description || action.label || ''}`.trimEnd()),
  ].join('\n')
}

export function buildPluginSidebarSection(summary) {
  const items = [
    {
      label: 'status',
      value: summary.status,
      tone: summary.status === 'error' ? 'warning' : summary.status === 'ready' ? 'success' : 'muted',
    },
    { label: 'loaded', value: String(summary.pluginCount), tone: summary.pluginCount ? 'success' : 'muted' },
    { label: 'hooks', value: String(summary.hookCount), tone: summary.hookCount ? 'info' : 'muted' },
    { label: 'sidebars', value: String(summary.sidebarCount), tone: summary.sidebarCount ? 'info' : 'muted' },
    { label: 'actions', value: String(summary.actionCount), tone: summary.actionCount ? 'info' : 'muted' },
  ]

  for (const plugin of summary.plugins.slice(0, 4)) {
    items.push({
      label: plugin.name,
      value: `${plugin.version || '0.0.0'} / ${plugin.hooks} hook(s)`,
      tone: 'text',
    })
  }

  if (summary.errors.length) {
    items.push({ label: 'error', value: summary.errors.at(-1).message, tone: 'warning' })
  }

  return {
    id: 'plugins',
    title: 'Plugins',
    items,
  }
}

export class TUIPluginRuntime {
  constructor({ cwd = process.cwd(), configDir = null, registry = null } = {}) {
    this.cwd = cwd
    this.configDir = configDir
    this.registry = registry || new PluginRegistry({ cwd, configDir })
    this.loaded = false
    this.loadError = null
    this.errors = []
    this.lastEvent = 'Plugin runtime idle'
    this.sidebarSections = []
    this.actions = new Map()
    this._listeners = []
    this._contributionDisposers = []
    this._attachRegistryEvents()
  }

  async load() {
    if (this.loaded && !this.loadError) return this.getSummary()

    try {
      await this.registry.load()
      this.loaded = true
      this.loadError = null
      this.lastEvent = 'Plugins loaded'
      await this.refreshContributions()
    } catch (error) {
      this.loaded = false
      this.loadError = error
      this._clearContributions()
      this._recordError('load', error)
    }

    return this.getSummary()
  }

  getSummary() {
    return summarizePlugins(this.registry, {
      loaded: this.loaded,
      loadError: this.loadError,
      errors: this.errors,
      lastEvent: this.lastEvent,
      sidebarCount: this.sidebarSections.length,
      actionCount: this.actions.size,
    })
  }

  buildSidebarSection(summary = this.getSummary()) {
    return buildPluginSidebarSection(summary)
  }

  buildSidebarSections(summary = this.getSummary()) {
    return [
      this.buildSidebarSection(summary),
      ...this.sidebarSections,
    ].slice(0, MAX_PLUGIN_SECTIONS + 1)
  }

  listActions() {
    return [...this.actions.values()].map(action => ({
      id: action.id,
      plugin: action.plugin,
      name: action.name,
      label: action.label,
      description: action.description,
    })).sort((a, b) => a.id.localeCompare(b.id))
  }

  async runAction(id, args = '', context = {}) {
    await this.load()
    const action = this.actions.get(String(id || '').trim())
    if (!action) throw new Error(`Unknown plugin action: ${id || '(empty)'}`)
    try {
      const result = await action.handler({
        args: String(args || ''),
        cwd: this.cwd,
        plugin: action.plugin,
        action: action.name,
        context,
      })
      this.lastEvent = `Plugin action: ${action.id}`
      return result == null ? '' : String(result)
    } catch (error) {
      this._recordError(`action ${action.id}`, error)
      throw error
    }
  }

  dispose() {
    this._clearContributions()
    for (const off of this._listeners.splice(0)) {
      try { off() } catch {}
    }
  }

  async refreshContributions() {
    this._clearContributions()
    for (const plugin of this.registry.list()) {
      if (!plugin?.tui) continue
      try {
        await this._loadPluginContribution(plugin)
      } catch (error) {
        this._recordError(`tui ${plugin.name}`, error)
      }
    }
    this.lastEvent = this.sidebarSections.length || this.actions.size
      ? 'Plugin TUI contributions loaded'
      : this.lastEvent
    return this.getSummary()
  }

  async _loadPluginContribution(plugin) {
    const api = this._createPluginApi(plugin)
    const result = typeof plugin.tui === 'function'
      ? await plugin.tui(api)
      : plugin.tui
    if (typeof result === 'function') this._contributionDisposers.push(result)
    else if (result && typeof result === 'object') this._applyContributionObject(plugin.name, result)
  }

  _createPluginApi(plugin) {
    const pluginName = plugin.name
    return {
      cwd: this.cwd,
      plugin: {
        name: pluginName,
        version: plugin.version,
        config: plugin.config || {},
      },
      sidebar: {
        register: (section) => this._registerSidebarSection(pluginName, section),
        add: (section) => this._registerSidebarSection(pluginName, section),
      },
      actions: {
        register: (action) => this._registerAction(pluginName, action),
      },
      lifecycle: {
        onDispose: (fn) => {
          if (typeof fn === 'function') this._contributionDisposers.push(fn)
        },
      },
    }
  }

  _applyContributionObject(pluginName, contribution) {
    const sections = [
      ...arrayFromMaybe(contribution.sidebarSections),
      ...arrayFromMaybe(contribution.sidebar),
      ...arrayFromMaybe(contribution.sections),
    ]
    for (const section of sections) this._registerSidebarSection(pluginName, section)
    for (const action of arrayFromMaybe(contribution.actions)) this._registerAction(pluginName, action)
  }

  _registerSidebarSection(pluginName, section) {
    const normalized = normalizeSidebarSection(pluginName, section)
    if (!normalized) return null
    this.sidebarSections = [
      ...this.sidebarSections.filter(item => item.id !== normalized.id),
      normalized,
    ].slice(-MAX_PLUGIN_SECTIONS)
    return normalized
  }

  _registerAction(pluginName, action) {
    const normalized = normalizeAction(pluginName, action)
    if (!normalized) return null
    if (this.actions.size >= MAX_PLUGIN_ACTIONS && !this.actions.has(normalized.id)) return null
    this.actions.set(normalized.id, normalized)
    return normalized
  }

  _clearContributions() {
    for (const dispose of this._contributionDisposers.splice(0)) {
      try { dispose() } catch {}
    }
    this.sidebarSections = []
    this.actions.clear()
  }

  _attachRegistryEvents() {
    const onRegistered = (plugin) => {
      this.lastEvent = `Plugin registered: ${plugin?.name || 'plugin'}`
    }
    const onUnregistered = (plugin) => {
      this.lastEvent = `Plugin unregistered: ${plugin?.name || 'plugin'}`
    }
    const onConfig = (plugin) => {
      this.lastEvent = `Plugin config updated: ${plugin?.name || 'plugin'}`
    }

    this.registry.on?.('plugin:registered', onRegistered)
    this.registry.on?.('plugin:unregistered', onUnregistered)
    this.registry.on?.('plugin:configUpdated', onConfig)
    this._listeners.push(
      () => this.registry.off?.('plugin:registered', onRegistered),
      () => this.registry.off?.('plugin:unregistered', onUnregistered),
      () => this.registry.off?.('plugin:configUpdated', onConfig),
    )
  }

  _recordError(stage, error) {
    const message = errorMessage(error)
    this.lastEvent = `Plugin ${stage} failed`
    this.errors.push({ stage, message, time: Date.now() })
    while (this.errors.length > MAX_ERRORS) this.errors.shift()
  }
}
