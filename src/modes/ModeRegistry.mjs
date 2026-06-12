// Chovy work mode registry.
// The registry keeps mode policy separate from tool implementation so CLI,
// REPL, sub-agents, and tests can assemble the same tool pool consistently.

import { normalizePermissionRules, normalizeToolNames, removeTools, selectTools } from '../tools/ToolCatalog.mjs'

export const ToolPermission = Object.freeze({
  ALLOW: 'allow',
  DENY: 'deny',
  ASK: 'ask',
  READONLY: 'readonly',
})

export const ModeKind = Object.freeze({
  PRIMARY: 'primary',
  SUBAGENT: 'subagent',
})

export const COMPOSE_SKILLS = Object.freeze([
  'compose:tdd',
  'compose:debug',
  'compose:verify',
  'compose:brainstorm',
  'compose:plan',
  'compose:execute',
  'compose:parallel',
  'compose:review',
  'compose:feedback',
  'compose:worktree',
  'compose:merge',
  'compose:subagent',
  'compose:new-skill',
])

const BUILTIN_MODES = Object.freeze({
  build: {
    name: 'build',
    label: 'Build',
    description: 'Default development mode with the full Chovy tool surface.',
    color: '#fb8147',
    icon: 'build',
    kind: ModeKind.PRIMARY,
    toolPermissions: {},
    permissionOverrides: { question: 'allow', plan_enter: 'allow' },
    disabledTools: [],
    enabledTools: [],
    allowedGroups: [],
    isPrimary: true,
    isSubagent: false,
    skills: [],
  },

  plan: {
    name: 'plan',
    label: 'Plan',
    description: 'Read-only analysis mode. It can inspect code and write planning state, but not edit the project.',
    color: '#c7e2a8',
    icon: 'plan',
    kind: ModeKind.PRIMARY,
    toolPermissions: {
      edit: ToolPermission.DENY,
      bash: ToolPermission.DENY,
      Compose: ToolPermission.DENY,
      Coordinator: ToolPermission.DENY,
    },
    permissionOverrides: { question: 'allow', plan_exit: 'allow' },
    disabledTools: ['edit', 'bash', 'Compose', 'Coordinator'],
    enabledTools: [],
    allowedGroups: [],
    isPrimary: true,
    isSubagent: false,
    skills: [],
  },

  compose: {
    name: 'compose',
    label: 'Compose',
    description: 'Workflow-aware mode for spec, plan, execution, verification, review, and sub-agent coordination.',
    color: '#a7a3d8',
    icon: 'compose',
    kind: ModeKind.PRIMARY,
    toolPermissions: {},
    permissionOverrides: { question: 'allow', skill: 'allow', compose: 'allow' },
    disabledTools: [],
    enabledTools: [],
    allowedGroups: [],
    isPrimary: true,
    isSubagent: false,
    skills: COMPOSE_SKILLS,
  },

  general: {
    name: 'general',
    label: 'General',
    description: 'General-purpose sub-agent for delegated development work.',
    color: '#aac4e1',
    icon: 'agent',
    kind: ModeKind.SUBAGENT,
    toolPermissions: {},
    permissionOverrides: { change_directory: 'deny' },
    disabledTools: [],
    enabledTools: [],
    allowedGroups: [],
    isPrimary: false,
    isSubagent: true,
    skills: [],
  },

  explore: {
    name: 'explore',
    label: 'Explore',
    description: 'Read-mostly sub-agent for repository exploration, search, and external documentation lookup.',
    color: '#f5c9b0',
    icon: 'explore',
    kind: ModeKind.SUBAGENT,
    toolPermissions: {
      '*': ToolPermission.DENY,
      read: ToolPermission.ALLOW,
      grep: ToolPermission.ALLOW,
      glob: ToolPermission.ALLOW,
      webfetch: ToolPermission.ALLOW,
      websearch: ToolPermission.ALLOW,
      bash: ToolPermission.ALLOW,
    },
    permissionOverrides: {
      '*': 'deny',
      read: 'allow',
      grep: 'allow',
      glob: 'allow',
      webfetch: 'allow',
      websearch: 'allow',
      bash: 'allow',
    },
    disabledTools: [],
    enabledTools: ['FileRead', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Bash'],
    allowedGroups: [],
    isPrimary: false,
    isSubagent: true,
    skills: [],
  },
})

function normalizeModeDefinition(name, definition) {
  const normalizedPermissions = normalizePermissionRules(definition.toolPermissions || {}) || {}
  const normalizedDisabled = normalizeToolNames(definition.disabledTools || [])
  const normalizedEnabled = normalizeToolNames(definition.enabledTools || [])
  return {
    name,
    label: definition.label || name,
    description: definition.description || '',
    color: definition.color || '#888888',
    icon: definition.icon || 'mode',
    kind: definition.kind || (definition.isSubagent ? ModeKind.SUBAGENT : ModeKind.PRIMARY),
    toolPermissions: normalizedPermissions,
    permissionOverrides: definition.permissionOverrides || {},
    disabledTools: normalizedDisabled,
    enabledTools: normalizedEnabled,
    allowedGroups: definition.allowedGroups || [],
    isPrimary: definition.isPrimary ?? definition.kind !== ModeKind.SUBAGENT,
    isSubagent: definition.isSubagent ?? definition.kind === ModeKind.SUBAGENT,
    skills: [...(definition.skills || [])],
  }
}

export class ModeRegistry {
  constructor() {
    /** @type {Map<string, object>} */
    this.modes = new Map()
    this._registerBuiltin()
  }

  _registerBuiltin() {
    for (const [name, def] of Object.entries(BUILTIN_MODES)) {
      this.modes.set(name, normalizeModeDefinition(name, def))
    }
  }

  register(name, definition) {
    if (this.modes.has(name)) throw new Error(`Mode "${name}" already exists`)
    this.modes.set(name, normalizeModeDefinition(name, definition))
  }

  get(name) {
    return this.modes.get(name)
  }

  list() {
    return Array.from(this.modes.values())
  }

  listPrimary() {
    return this.list().filter(mode => mode.isPrimary)
  }

  listSubagents() {
    return this.list().filter(mode => mode.isSubagent)
  }

  checkToolPermission(modeName, toolName) {
    const mode = this.modes.get(modeName)
    if (!mode) return ToolPermission.DENY
    const names = normalizeToolNames([toolName])
    for (const name of names) {
      const rule = mode.toolPermissions[name]
      if (rule) return rule
    }
    return mode.toolPermissions['*'] || ToolPermission.ALLOW
  }

  isToolDisabled(modeName, toolName) {
    const mode = this.modes.get(modeName)
    if (!mode) return true
    return this.assembleTools(modeName, [{ name: toolName }]).length === 0
  }

  isToolAllowlisted(modeName, toolName) {
    const mode = this.modes.get(modeName)
    if (!mode) return false
    if (mode.enabledTools.length === 0 && mode.allowedGroups.length === 0) return true
    return selectTools([{ name: toolName }], [...mode.enabledTools, ...mode.allowedGroups.map(group => `group:${group}`)]).length > 0
  }

  getPermissionOverrides(modeName) {
    const mode = this.modes.get(modeName)
    return mode?.permissionOverrides || {}
  }

  getSkills(modeName) {
    const mode = this.modes.get(modeName)
    return mode?.skills || []
  }

  getNextPrimary(currentMode) {
    const primaries = this.listPrimary()
    if (primaries.length === 0) return null
    const idx = primaries.findIndex(mode => mode.name === currentMode)
    return primaries[(idx + 1) % primaries.length]
  }

  getToolSelectors(modeName) {
    const mode = this.modes.get(modeName)
    if (!mode) return { allowed: [], denied: ['*'] }
    return {
      allowed: [...mode.enabledTools, ...mode.allowedGroups.map(group => `group:${group}`)],
      denied: [...mode.disabledTools],
    }
  }

  assembleTools(modeName, tools) {
    const mode = this.modes.get(modeName)
    if (!mode) return []
    const allowSelectors = [...mode.enabledTools, ...mode.allowedGroups.map(group => `group:${group}`)]
    let pool = allowSelectors.length ? selectTools(tools, allowSelectors) : [...tools]
    pool = removeTools(pool, mode.disabledTools)
    pool = pool.filter(tool => this.checkToolPermission(modeName, tool.name) !== ToolPermission.DENY)
    return pool
  }

  describeMode(modeName) {
    const mode = this.modes.get(modeName)
    if (!mode) return null
    return {
      name: mode.name,
      label: mode.label,
      description: mode.description,
      primary: mode.isPrimary,
      subagent: mode.isSubagent,
      skills: mode.skills.length,
      deniedTools: mode.disabledTools,
      allowedTools: mode.enabledTools,
      allowedGroups: mode.allowedGroups,
    }
  }
}

let _instance = null

export function getModeRegistry() {
  if (!_instance) _instance = new ModeRegistry()
  return _instance
}

export function resetModeRegistry() {
  _instance = null
}
