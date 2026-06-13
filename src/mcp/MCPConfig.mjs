// ============================================================
// MCPConfig �?MCP 服务器配�?// 支持本地 (stdio) 和远�?(HTTP/SSE) 服务�?// ============================================================

/**
 * MCP 服务器类
   * @enum {string}
 */
export const MCPServerType = {
  LOCAL: 'local',
  REMOTE: 'remote',
}

export const MAX_MCP_COMMAND_PARTS = 128
export const MAX_MCP_COMMAND_PART_LENGTH = 8192
export const MAX_MCP_ENV_VALUE_LENGTH = 32768

/**
 * MCP 配置 Schema
 * @typedef {Object} MCPConfig
 * @property {string} type - 服务器类�?(local/remote)
 * @property {string[]} [command] - 本地服务器命令和参数
 * @property {string} [url] - 远程服务�?URL
 * @property {Object} [environment] - 环境变量
 * @property {Object} [headers] - HTTP 
   * @property {boolean} [enabled] - 是否启用
 * @property {number} [timeout] - 超时时间 (ms)
 */

/**
 * 从配置对象创�?MCP 配置
 * @param {string} name - 服务器名
   * @param {object} config - 配置对象
 * @returns {MCPConfig}
 */
export function fromConfig(name, config) {
  if (!config || typeof config !== 'object') {
    throw new Error(`Invalid MCP config for "${name}"`)
  }

  // 检测类�
  const type = detectType(config)

  if (type === MCPServerType.LOCAL) {
    return fromLocalConfig(name, config)
  } else if (type === MCPServerType.REMOTE) {
    return fromRemoteConfig(name, config)
  }

  throw new Error(`Cannot detect MCP server type for "${name}"`)
}

/**
 * 从本地配置创
   * @param {string} name - 服务器名
   * @param {object} config - 配置对象
 * @returns {MCPConfig}
 */
export function fromLocalConfig(name, config) {
  const command = config.command
  if (!command) {
    throw new Error(`Local MCP server "${name}" requires a command`)
  }

  // 支持字符串或数组格式
  const args = Array.isArray(config.args) ? config.args : []
  const cmdArray = normalizeCommandArray(name, command, args)

  return {
    name,
    type: MCPServerType.LOCAL,
    command: cmdArray,
    environment: normalizeEnvironment(name, config.environment || config.env),
    enabled: config.disabled !== true && config.enabled !== false,
    timeout: config.timeout,
  }
}

/**
 * 从远程配置创
   * @param {string} name - 服务器名
   * @param {object} config - 配置对象
 * @returns {MCPConfig}
 */
export function fromRemoteConfig(name, config) {
  const url = config.url
  if (!url) {
    throw new Error(`Remote MCP server "${name}" requires a URL`)
  }

  return {
    name,
    type: MCPServerType.REMOTE,
    url,
    headers: config.headers,
    enabled: config.disabled !== true && config.enabled !== false,
    timeout: config.timeout,
    oauth: config.oauth,
  }
}

/**
 * 检测服务器类型
 * @param {object} config - 配置对象
 * @returns {string} 服务器类�? */
export function detectType(config) {
  // 显式指定类型
  if (config.type === 'local' || config.type === 'stdio') {
    return MCPServerType.LOCAL
  }
  if (config.type === 'remote' || config.type === 'http' || config.type === 'streamable-http') {
    return MCPServerType.REMOTE
  }

  // 根据字段推断
  if (config.command) return MCPServerType.LOCAL
  if (config.url) return MCPServerType.REMOTE

  return MCPServerType.LOCAL
}

/**
 * �?Claude Code 配置格式转换
 * @param {string} name - 服务器名
   * @param {object} config - Claude Code 格式配置
 * @returns {MCPConfig|null} 转换后的配置，或 null 如果不支�? */
export function fromClaudeConfig(name, config) {
  if (!config || typeof config !== 'object') return null

  // 不支�?SSE 传输
  if (config.type === 'sse') return null

  const args = Array.isArray(config.args) ? config.args : []
  const enabled = config.disabled !== true && config.enabled !== false
  const environment = normalizeEnvironment(name, config.environment || config.env)
  const timeout = typeof config.timeout === 'number' ? config.timeout : undefined

  // 本地服务�
  if (typeof config.command === 'string') {
    return {
      name,
      type: MCPServerType.LOCAL,
      command: normalizeCommandArray(name, config.command, args),
      environment,
      enabled,
      timeout,
    }
  }

  // 远程服务�
  if (typeof config.url === 'string') {
    return {
      name,
      type: MCPServerType.REMOTE,
      url: config.url,
      headers: config.headers,
      enabled,
      timeout,
      oauth: config.oauth,
    }
  }

  return null
}

/**
 * 验证 MCP 配置
 * @param {MCPConfig} config - MCP 配置
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateConfig(config) {
  const errors = []

  if (!config.name) {
    errors.push('MCP config must have a name')
  }

  if (!config.type) {
    errors.push('MCP config must have a type')
  }

  if (config.type === MCPServerType.LOCAL) {
    if (!config.command || !Array.isArray(config.command) || config.command.length === 0) {
      errors.push('Local MCP server must have a command array')
    } else {
      try {
        normalizeCommandArray(config.name || 'mcp', config.command, [])
      } catch (err) {
        errors.push(err.message)
      }
    }

    try {
      normalizeEnvironment(config.name || 'mcp', config.environment)
    } catch (err) {
      errors.push(err.message)
    }
  }

  if (config.type === MCPServerType.REMOTE) {
    if (!config.url) {
      errors.push('Remote MCP server must have a URL')
    }
  }

  return { valid: errors.length === 0, errors }
}

function normalizeCommandArray(name, command, args = []) {
  const cmdArray = Array.isArray(command) ? command : [command, ...args]
  if (cmdArray.length === 0) {
    throw new Error(`Local MCP server "${name}" requires a command`)
  }
  if (cmdArray.length > MAX_MCP_COMMAND_PARTS) {
    throw new Error(`Local MCP server "${name}" command has too many arguments`)
  }

  return cmdArray.map((part, index) => {
    if (typeof part !== 'string') {
      throw new Error(`Local MCP server "${name}" command part ${index} must be a string`)
    }
    if (index === 0 && part.trim() === '') {
      throw new Error(`Local MCP server "${name}" command executable must not be empty`)
    }
    if (part.includes('\0')) {
      throw new Error(`Local MCP server "${name}" command part ${index} contains a NUL byte`)
    }
    if (part.length > MAX_MCP_COMMAND_PART_LENGTH) {
      throw new Error(`Local MCP server "${name}" command part ${index} is too long`)
    }
    return part
  })
}

function normalizeEnvironment(name, environment) {
  if (environment === undefined || environment === null) return undefined
  if (typeof environment !== 'object' || Array.isArray(environment)) {
    throw new Error(`Local MCP server "${name}" environment must be an object`)
  }

  const normalized = {}
  for (const [key, value] of Object.entries(environment)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Local MCP server "${name}" environment key "${key}" is invalid`)
    }
    if (typeof value !== 'string') {
      throw new Error(`Local MCP server "${name}" environment value for "${key}" must be a string`)
    }
    if (value.includes('\0')) {
      throw new Error(`Local MCP server "${name}" environment value for "${key}" contains a NUL byte`)
    }
    if (value.length > MAX_MCP_ENV_VALUE_LENGTH) {
      throw new Error(`Local MCP server "${name}" environment value for "${key}" is too long`)
    }
    normalized[key] = value
  }
  return normalized
}
