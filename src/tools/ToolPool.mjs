// Mode-aware tool pool assembly.
// Keep this module free of concrete tool imports so policy can be tested without optional runtime deps.

import { getModeRegistry } from '../modes/ModeRegistry.mjs'
import { normalizePermissionRules, normalizeToolNames, removeTools, selectTools } from './ToolCatalog.mjs'

export function assembleToolPool({
  baseTools = [],
  mode = null,
  allowedTools = null,
  disallowedTools = [],
  permissionRules = null,
} = {}) {
  let pool = [...baseTools]

  if (mode) pool = getModeRegistry().assembleTools(mode, pool)
  if (allowedTools) pool = selectTools(pool, normalizeToolNames(allowedTools))
  if (disallowedTools.length > 0) pool = removeTools(pool, normalizeToolNames(disallowedTools))

  const normalizedRules = normalizePermissionRules(permissionRules)
  if (normalizedRules) {
    const denied = Object.entries(normalizedRules)
      .filter(([, value]) => value === 'deny')
      .map(([name]) => name)
    pool = removeTools(pool, denied)
  }

  return pool
}
