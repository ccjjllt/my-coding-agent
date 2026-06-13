// ============================================================
// ConfigTool �?配置管理工具
//
// 功能�?// - 读取/写入/列出配置�?// - 支持全局和项目级配置
// - 配置验证
// ============================================================

import { buildTool } from '../types/index.mjs'
import { readFile, mkdir } from 'fs/promises'
import { resolve, dirname } from 'path'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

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

    const configPath = scope === 'global'
      ? resolve(process.env.HOME || process.env.USERPROFILE, '.config', 'cc', 'cc.json')
      : resolve(cwd, '.cc', 'cc.json')

    try {
      // 确保目录存在
      await mkdir(dirname(configPath), { recursive: true })

      let config = {}
      try {
        const raw = await readFile(configPath, 'utf-8')
        config = JSON.parse(raw)
      } catch {
        // 配置文件不存在，使用空对
        }

      switch (action) {
        case 'get': {
          if (!key) {
            return { output: 'Error: key is required for get action', isError: true }
          }
          const val = key.split('.').reduce((obj, k) => obj?.[k], config)
          return {
            output: val !== undefined ? stringifyRedacted(val, key) : `Key "${key}" not found`,
            metadata: { key, value: redactConfigValue(val, key), scope, redacted: val !== undefined && isSensitivePath(key) },
          }
        }

        case 'set': {
          if (!key || value === undefined) {
            return { output: 'Error: key and value are required for set action', isError: true }
          }
          // 支持嵌套�
          const keys = key.split('.')
          let obj = config
          for (let i = 0; i < keys.length - 1; i++) {
            if (!obj[keys[i]] || typeof obj[keys[i]] !== 'object') {
              obj[keys[i]] = {}
            }
            obj = obj[keys[i]]
          }
          
          // 尝试解析 JSON �
          let parsedValue = value
          try {
            parsedValue = JSON.parse(value)
          } catch {
            // 保持字符串
            }
          
          obj[keys[keys.length - 1]] = parsedValue
          await atomicWriteFile(configPath, JSON.stringify(config, null, 2), 'utf-8')
          return {
            output: `Set "${key}" = ${stringifyRedacted(parsedValue, key)} in ${scope} config`,
            metadata: { key, value: redactConfigValue(parsedValue, key), scope, path: configPath, redacted: isSensitivePath(key) },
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
          const deleteKeys = key.split('.')
          let deleteObj = config
          for (let i = 0; i < deleteKeys.length - 1; i++) {
            if (!deleteObj[deleteKeys[i]]) {
              return { output: `Key "${key}" not found`, isError: true }
            }
            deleteObj = deleteObj[deleteKeys[i]]
          }
          const deleteKey = deleteKeys[deleteKeys.length - 1]
          if (!(deleteKey in deleteObj)) {
            return { output: `Key "${key}" not found`, isError: true }
          }
          delete deleteObj[deleteKey]
          await atomicWriteFile(configPath, JSON.stringify(config, null, 2), 'utf-8')
          return {
            output: `Deleted "${key}" from ${scope} config`,
            metadata: { key, scope },
          }
        }

        default:
          return { output: `Unknown action: ${action}`, isError: true }
      }
    } catch (err) {
      return { output: `Error: ${err.message}`, isError: true }
    }
  },
})
