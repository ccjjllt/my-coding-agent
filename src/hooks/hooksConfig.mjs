import { dirname, join } from 'path'
import { homedir } from 'os'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { getSessionHooks } from './sessionHooks.mjs'

const HOOK_SOURCES = {
  userSettings: join(homedir(), '.chovy-code', 'settings.json'),
  projectSettings: '.chovy-code/settings.json',
  localSettings: '.chovy-code/settings.local.json',
}

const KNOWN_HOOK_EVENTS = new Set([
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied',
  'Notification',
  'UserPromptSubmit',
  'SessionStart',
  'SessionEnd',
  'Stop',
  'StopFailure',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
  'PostCompact',
])

function resolveHookConfigPath(source, cwd) {
  if (source === 'userSettings') return HOOK_SOURCES.userSettings
  return join(cwd, HOOK_SOURCES[source] || source)
}

function readJsonObject(filePath, label) {
  let content
  try {
    content = readFileSync(filePath, 'utf-8')
  } catch (err) {
    throw new Error(`Failed to read ${label} at ${filePath}: ${err.message}`)
  }

  let parsed
  try {
    parsed = JSON.parse(content)
  } catch (err) {
    throw new Error(`Malformed ${label} at ${filePath}: ${err.message}`)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid ${label} at ${filePath}: expected a JSON object`)
  }

  return parsed
}

function readHooksObject(filePath) {
  const config = readJsonObject(filePath, 'hooks config')
  if (config.hooks === undefined) return {}
  if (!config.hooks || typeof config.hooks !== 'object' || Array.isArray(config.hooks)) {
    throw new Error(`Invalid hooks config at ${filePath}: hooks must be an object`)
  }
  return config.hooks
}

export function loadHooksFromSource(source, cwd) {
  const filePath = resolveHookConfigPath(source, cwd)
  if (!existsSync(filePath)) return {}
  return readHooksObject(filePath)
}

export function loadHooksConfig(cwd) {
  const merged = {}
  const sources = ['userSettings', 'projectSettings', 'localSettings']

  for (const source of sources) {
    const config = loadHooksFromSource(source, cwd)

    for (const [event, matchers] of Object.entries(config)) {
      if (!merged[event]) merged[event] = []
      if (!Array.isArray(matchers)) continue

      for (const matcher of matchers) {
        merged[event].push({
          ...matcher,
          _source: source,
        })
      }
    }
  }

  for (const event of Object.keys(merged)) {
    const sessionMatchers = getSessionHooks(event)
    if (sessionMatchers.length > 0) {
      merged[event].push(...sessionMatchers.map(m => ({
        ...m,
        _source: 'session',
      })))
    }
  }

  return merged
}

export function getHooksForEvent(event, cwd) {
  const config = loadHooksConfig(cwd)
  return config[event] || []
}

export function saveHooksConfig(source, hooks, cwd) {
  const filePath = resolveHookConfigPath(source, cwd)

  const config = existsSync(filePath)
    ? readJsonObject(filePath, 'hooks config')
    : {}

  config.hooks = hooks

  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
}

export function validateHooksConfig(hooks) {
  const errors = []

  for (const [event, matchers] of Object.entries(hooks)) {
    if (!KNOWN_HOOK_EVENTS.has(event)) {
      errors.push(`Unknown event: ${event}`)
    }

    if (!Array.isArray(matchers)) {
      errors.push(`${event}: matchers must be an array`)
      continue
    }

    for (const matcher of matchers) {
      if (!matcher.hooks || !Array.isArray(matcher.hooks)) {
        errors.push(`${event}: missing hooks array`)
        continue
      }

      for (const hook of matcher.hooks) {
        if (!hook.type) {
          errors.push(`${event}: hook missing type`)
        }

        if (hook.type === 'command' && !hook.command) {
          errors.push(`${event}: command hook missing command`)
        }

        if (hook.type === 'http' && !hook.url) {
          errors.push(`${event}: http hook missing url`)
        }

        if (hook.type === 'prompt' && !hook.prompt) {
          errors.push(`${event}: prompt hook missing prompt`)
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}
