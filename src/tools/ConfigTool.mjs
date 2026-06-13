// ============================================================
// ConfigTool - project/global configuration management
// ============================================================

import { mkdir, readFile } from 'fs/promises'
import { dirname, resolve } from 'path'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { buildTool } from '../types/index.mjs'

const REDACTED = '[REDACTED]'
const SENSITIVE_KEY_RE = /(?:api[_-]?key|secret|token|password|authorization|credential|bearer)/i

function isSensitivePath(path = '') {
  return String(path).split('.').some(part => SENSITIVE_KEY_RE.test(part))
}

function redactConfigValue(value, path = '') {
  if (isSensitivePath(path)) return REDACTED
  if (Array.isArray(value)) return value.map((item, index) => redactConfigValue(item, `${path}.${index}`))
  if (value && typeof value === 'object') {
    const redacted = {}
    for (const [key, child] of Object.entries(value)) {
      redacted[key] = redactConfigValue(child, path ? `${path}.${key}` : key)
    }
    return redacted
  }
  return value
}

function stringifyRedacted(value, path = '') {
  return JSON.stringify(redactConfigValue(value, path), null, 2)
}

function parseConfigValue(value) {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

async function loadConfig(configPath) {
  try {
    const raw = await readFile(configPath, 'utf-8')
    let config
    try {
      config = JSON.parse(raw)
    } catch (err) {
      throw new Error(`Failed to parse config file ${configPath}: ${err.message}`, { cause: err })
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error(`Config file must contain a JSON object: ${configPath}`)
    }
    return config
  } catch (err) {
    if (err?.code === 'ENOENT') return {}
    if (err.message?.startsWith('Failed to parse config file') || err.message?.startsWith('Config file must contain')) throw err
    throw new Error(`Failed to read config file ${configPath}: ${err.message}`, { cause: err })
  }
}

function getNested(config, key) {
  return key.split('.').reduce((obj, part) => obj?.[part], config)
}

function setNested(config, key, value) {
  const keys = key.split('.')
  let obj = config
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (!obj[keys[i]] || typeof obj[keys[i]] !== 'object' || Array.isArray(obj[keys[i]])) {
      obj[keys[i]] = {}
    }
    obj = obj[keys[i]]
  }
  obj[keys[keys.length - 1]] = value
}

function deleteNested(config, key) {
  const keys = key.split('.')
  let obj = config
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (!obj[keys[i]] || typeof obj[keys[i]] !== 'object') return false
    obj = obj[keys[i]]
  }
  const leaf = keys[keys.length - 1]
  if (!(leaf in obj)) return false
  delete obj[leaf]
  return true
}

export const ConfigTool = buildTool({
  name: 'Config',
  description: 'Manage configuration settings. Read, write, or list configuration values.',
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['get', 'set', 'list', 'delete'],
        description: 'Action to perform',
      },
      key: {
        type: 'string',
        description: 'Configuration key (e.g., "model", "provider", "theme")',
      },
      value: {
        type: 'string',
        description: 'Value to set (for set action)',
      },
      scope: {
        type: 'string',
        enum: ['global', 'project'],
        description: 'Configuration scope (default: project)',
        default: 'project',
      },
    },
    required: ['action'],
  },

  isReadOnly: (input) => input?.action === 'get' || input?.action === 'list',

  renderToolUseMessage: (input) => {
    switch (input?.action) {
      case 'get': return `Get config: ${input.key}`
      case 'set': return `Set config: ${input.key} = ${isSensitivePath(input.key) ? REDACTED : input.value}`
      case 'list': return 'List all config'
      case 'delete': return `Delete config: ${input.key}`
      default: return 'Config'
    }
  },

  call: async (input, context) => {
    const { action, key, value, scope = 'project' } = input
    const cwd = context.cwd
    const home = process.env.HOME || process.env.USERPROFILE

    const configPath = scope === 'global'
      ? resolve(home, '.config', 'cc', 'cc.json')
      : resolve(cwd, '.cc', 'cc.json')

    try {
      await mkdir(dirname(configPath), { recursive: true })
      const config = await loadConfig(configPath)

      switch (action) {
        case 'get': {
          if (!key) {
            return { output: 'Error: key is required for get action', isError: true }
          }
          const val = getNested(config, key)
          return {
            output: val !== undefined ? stringifyRedacted(val, key) : `Key "${key}" not found`,
            metadata: { key, value: redactConfigValue(val, key), scope, redacted: val !== undefined && isSensitivePath(key) },
          }
        }

        case 'set': {
          if (!key || value === undefined) {
            return { output: 'Error: key and value are required for set action', isError: true }
          }
          const parsedValue = parseConfigValue(value)
          setNested(config, key, parsedValue)
          await atomicWriteFile(configPath, JSON.stringify(config, null, 2), 'utf-8')
          return {
            output: `Set "${key}" = ${stringifyRedacted(parsedValue, key)} in ${scope} config`,
            metadata: { key, value: redactConfigValue(parsedValue, key), scope, path: configPath, redacted: isSensitivePath(key), atomic: true },
          }
        }

        case 'list': {
          const entries = Object.entries(config)
          if (entries.length === 0) {
            return { output: 'No configuration found', metadata: { scope, entries: [] } }
          }
          const safeConfig = redactConfigValue(config)
          const lines = Object.entries(safeConfig).map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
          return {
            output: lines.join('\n'),
            metadata: { scope, entries: safeConfig, redacted: JSON.stringify(safeConfig) !== JSON.stringify(config) },
          }
        }

        case 'delete': {
          if (!key) {
            return { output: 'Error: key is required for delete action', isError: true }
          }
          if (!deleteNested(config, key)) {
            return { output: `Key "${key}" not found`, isError: true }
          }
          await atomicWriteFile(configPath, JSON.stringify(config, null, 2), 'utf-8')
          return {
            output: `Deleted "${key}" from ${scope} config`,
            metadata: { key, scope, path: configPath, atomic: true },
          }
        }

        default:
          return { output: `Unknown action: ${action}`, isError: true }
      }
    } catch (err) {
      return { output: `Error: ${err.message}`, isError: true, metadata: { path: configPath } }
    }
  },
})
