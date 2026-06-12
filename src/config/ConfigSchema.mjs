// ============================================================
// ConfigSchema ?配置字段定义和验?// ============================================================

/**
 * 默认配置? */
export const DEFAULT_CONFIG = {
  $schema: 'https://mimo.xiaomi.com//config.json',
  model: undefined,
  small_model: undefined,
  default_agent: 'build',
  provider: {},
  disabled_providers: [],
  enabled_providers: undefined,
  agent: {},
  command: {},
  permission: {},
  tool: {},
  mcp: {},
  plugin: [],
  skills: {},
  lsp: {},
  formatter: {},
  instructions: [],
  share: 'manual',
  autoupdate: true,
  compaction: {
    auto: true,
    prune: true,
    tail_turns: 2,
    reserved: 10000,
  },
  checkpoint: {
    thresholds: ['40%', '60%', '80%'],
    reserved: 20000,
  },
  snapshot: true,
  watcher: {
    ignore: ['node_modules/**', 'dist/**', '.git/**'],
  },
  server: {},
  enterprise: {},
  username: undefined,
  logLevel: 'info',
  experimental: {},
}

/**
 * 配置字段类型定义
 */
export const CONFIG_FIELDS = {
  $schema: { type: 'string', description: 'JSON Schema URL' },
  model: { type: 'string', description: '默认主模?(provider_id/model_id)' },
  small_model: { type: 'string', description: '轻量任务模型' },
  default_agent: { type: 'string', description: '默认代理' },
  provider: { type: 'object', description: '提供商配' },
  disabled_providers: { type: 'array', items: 'string', description: '禁用的提供商' },
  enabled_providers: { type: 'array', items: 'string', description: '启用的提供商白名' },
  agent: { type: 'object', description: '代理定义' },
  command: { type: 'object', description: '自定义命' },
  permission: { type: ['object', 'string'], enum: ['allow', 'ask', 'deny'], description: '权限规则' },
  tool: { type: 'object', description: '工具调用风格' },
  mcp: { type: 'object', description: 'MCP 服务' },
  plugin: { type: 'array', items: 'string', description: '插件列表' },
  skills: { type: 'object', description: '技能配' },
  lsp: { type: ['object', 'false'], description: 'LSP 配置' },
  formatter: { type: ['object', 'false'], description: '格式化程' },
  instructions: { type: 'array', items: 'string', description: '指令文件' },
  share: { type: 'string', enum: ['manual', 'auto', 'disabled'], description: '分享行为' },
  autoupdate: { type: ['boolean', 'string'], enum: [true, false, 'notify'], description: '自动更新' },
  compaction: { type: 'object', description: '上下文压缩配' },
  checkpoint: { type: 'object', description: 'Checkpoint 配置' },
  snapshot: { type: 'boolean', description: '启用快照' },
  watcher: { type: 'object', description: '文件监视器配' },
  server: { type: 'object', description: '服务器配' },
  enterprise: { type: 'object', description: '企业配置' },
  username: { type: 'string', description: '自定义用户名' },
  logLevel: { type: 'string', enum: ['debug', 'info', 'warn', 'error'], description: '日志级别' },
  experimental: { type: 'object', description: '实验性功' },
}

/**
 * 提供商配?Schema
 */
export const PROVIDER_SCHEMA = {
  apiKey: { type: 'string', description: 'API 密钥' },
  baseURL: { type: 'string', description: '自定义端?URL' },
  enterpriseUrl: { type: 'string', description: '企业版端' },
  timeout: { type: ['number', 'false'], description: '请求超时 (ms)' },
  chunkTimeout: { type: ['number', 'false'], description: '流式响应 chunk 间超' },
}

/**
 * 代理配置 Schema
 */
export const AGENT_SCHEMA = {
  description: { type: 'string', description: '代理描述' },
  model: { type: 'string', description: '代理模型' },
  provider: { type: 'string', description: '代理独立提供商' },
  providerKey: { type: 'string', description: '代理独立提供商 key' },
  apiKey: { type: 'string', description: '代理独立 API Key' },
  baseURL: { type: 'string', description: '代理独立 API 端点' },
  maxTurns: { type: 'number', description: '代理最大轮数' },
  prompt: { type: 'string', description: '代理提示' },
  tools: { type: 'object', description: '工具权限' },
  mode: { type: 'string', enum: ['primary', 'subagent'], description: '代理模式' },
  color: { type: 'string', description: '显示颜色' },
  permission: { type: 'object', description: '代理权限' },
}

/**
 * 压缩配置 Schema
 */
export const COMPACTION_SCHEMA = {
  auto: { type: 'boolean', default: true, description: '自动压缩' },
  prune: { type: 'boolean', default: true, description: '裁剪旧工具输' },
  tail_turns: { type: 'number', default: 2, description: '保留的最近对话轮' },
  preserve_recent_tokens: { type: 'number', description: '保留的最?Token ' },
  reserved: { type: 'number', default: 10000, description: 'Token 缓冲' },
}

/**
 * Checkpoint 配置 Schema
 */
export const CHECKPOINT_SCHEMA = {
  thresholds: { type: 'array', items: 'string', default: ['40%', '60%', '80%'], description: '触发阈' },
  reserved: { type: 'number', default: 20000, description: 'Token 缓冲' },
  max_writer_failures: { type: 'number', default: 3, description: '最大写入失败次' },
}

/**
 * 服务器配?Schema
 */
export const SERVER_SCHEMA = {
  port: { type: 'number', description: '监听端口' },
  hostname: { type: 'string', description: '监听主机' },
  mdns: { type: 'boolean', description: '启用 mDNS' },
  mdnsDomain: { type: 'string', default: 'opencode.local', description: 'mDNS 域名' },
  cors: { type: 'array', items: 'string', description: 'CORS 来源' },
}

/**
 * 验证配置对象
 * @param {object} config - 配置对象
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateConfig(config) {
  const errors = []

  if (!config || typeof config !== 'object') {
    return { valid: false, errors: ['Config must be an object'] }
  }

  // 验证顶层字段类型
  for (const [key, value] of Object.entries(config)) {
    if (key === '$schema') continue // 跳过 schema 字段

    const fieldDef = CONFIG_FIELDS[key]
    if (!fieldDef) {
      // 允许未知字段（向后兼容）
      continue
    }

    const error = validateField(key, value, fieldDef)
    if (error) errors.push(error)
  }

  // 验证嵌套对象
  if (config.compaction) {
    const error = validateObject('compaction', config.compaction, COMPACTION_SCHEMA)
    if (error) errors.push(error)
  }

  if (config.checkpoint) {
    const error = validateObject('checkpoint', config.checkpoint, CHECKPOINT_SCHEMA)
    if (error) errors.push(error)
  }

  if (config.server) {
    const error = validateObject('server', config.server, SERVER_SCHEMA)
    if (error) errors.push(error)
  }

  // 验证 model 格式
  if (config.model && typeof config.model === 'string') {
    if (!config.model.includes('/')) {
      errors.push('model must be in format "provider_id/model_id"')
    }
  }

  return { valid: errors.length === 0, errors }
}

/**
 * 验证单个字段
 */
function validateField(name, value, fieldDef) {
  if (value === undefined || value === null) return null

  const types = Array.isArray(fieldDef.type) ? fieldDef.type : [fieldDef.type]
  const typeMatch = types.some(type => {
    if (type === 'array') return Array.isArray(value)
    if (type === 'object') return typeof value === 'object' && !Array.isArray(value)
    if (type === 'string') return typeof value === 'string'
    if (type === 'number') return typeof value === 'number'
    if (type === 'boolean') return typeof value === 'boolean'
    if (type === 'false') return value === false
    return true
  })

  if (!typeMatch) {
    return `${name} must be of type ${types.join(' | ')}`
  }

  // 验证 enum。对象类型字段（如 permission 的细粒度规则）不走标量枚举。
  if (fieldDef.enum && (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') && !fieldDef.enum.includes(value)) {
    return `${name} must be one of: ${fieldDef.enum.join(', ')}`
  }

  return null
}

/**
 * 验证嵌套对象
 */
function validateObject(name, obj, schema) {
  if (!obj || typeof obj !== 'object') return null

  for (const [key, value] of Object.entries(obj)) {
    const fieldDef = schema[key]
    if (!fieldDef) continue

    const error = validateField(`${name}.${key}`, value, fieldDef)
    if (error) return error
  }

  return null
}

/**
 * 获取默认配置（深拷贝? */
export function getDefaultConfig() {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG))
}

export const ConfigSchema = {
  DEFAULT_CONFIG,
  CONFIG_FIELDS,
  PROVIDER_SCHEMA,
  AGENT_SCHEMA,
  COMPACTION_SCHEMA,
  CHECKPOINT_SCHEMA,
  SERVER_SCHEMA,
  validateConfig,
  getDefaultConfig,
}
