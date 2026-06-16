// ============================================================
// Swarm 运行器 — 后端检测 + 队友执行
// ============================================================

import { spawnSync } from 'child_process'

function hasTmux() {
  const result = spawnSync('tmux', ['-V'], { stdio: ['ignore', 'ignore', 'ignore'], timeout: 3000 })
  return result.status === 0
}

/**
 * 后端类型
 */
export const BACKEND_TYPES = ['in-process', 'tmux', 'iterm2']

/**
 * 检测可用的后端
 *
 * 优先级：
 * 1. tmux（如果在 tmux 会话中）
 * 2. tmux（如果 tmux 可用）
 * 3. in-process（默认）
 *
 * @returns {Promise<string>} 可用的后端类型
 */
export async function detectBackend() {
  // 检查 tmux
  try {
    const tmuxEnv = process.env.TMUX
    if (tmuxEnv) {
      return 'tmux'
    }
    // 检查 tmux 是否安装
    if (hasTmux()) return 'tmux'
  } catch {}

  // 默认 in-process
  return 'in-process'
}

/**
 * 检查 tmux 是否可用
 * @returns {boolean}
 */
export function isTmuxAvailable() {
  try { return hasTmux() } catch { return false }
}

/**
 * 检查 iTerm2 是否可用
 * @returns {boolean}
 */
export function isITermAvailable() {
  return false // Windows 不支持 iTerm2
}

/**
 * 后端执行器接口
 *
 * 每个后端实现：
 * - spawn(config): 生成队友
 * - sendMessage(agentId, message): 发送消息
 * - terminate(agentId, reason): 终止队友
 * - kill(agentId): 强制杀死
 * - isActive(agentId): 检查是否活跃
 */
export class InProcessBackend {
  constructor() {
    this.type = 'in-process'
    this.agents = new Map()
  }

  async isAvailable() {
    return true
  }

  /**
   * 生成队友
   * @param {object} config
   * @returns {{agentId: string, status: string}}
   */
  async spawn(config = {}) {
    const { QueryEngine } = await import('../query/QueryEngine.mjs')
    const { assembleToolPool, getAllTools } = await import('../tools/index.mjs')

    const agentId = config.agentId || `agent-${Date.now().toString(36)}`
    const cwd = config.cwd || process.cwd()
    const runtimeConfig = config.runtimeConfig || config.config || {}
    const permissionCtx = await createBackendPermissionContext(config, cwd, runtimeConfig)

    const workMode = config.workMode || 'general'
    const baseTools = getAllTools()
    const engine = new QueryEngine({
      tools: assembleToolPool({ baseTools, mode: workMode }),
      cwd,
      model: config.model || 'claude-sonnet-4-20250514',
      providerKey: config.providerKey || 'anthropic',
      provider: config.provider,
      runtimeConfig,
      workMode,
      permissionCtx,
      maxTurns: config.maxTurns || 30,
    })

    this.agents.set(agentId, { engine, config, createdAt: Date.now() })

    return { agentId, status: 'spawned' }
  }

  /**
   * 发送消息给队友
   * @param {string} agentId
   * @param {string} message
   */
  async sendMessage(agentId, message) {
    const agent = this.agents.get(agentId)
    if (!agent) throw new Error(`Agent ${agentId} not found`)

    const results = []
    for await (const event of agent.engine.submitMessage(message)) {
      if (event.type === 'text_delta') results.push(event.data.text)
    }

    return results.join('')
  }

  /**
   * 终止队友
   * @param {string} agentId
   * @param {string} [reason]
   * @returns {boolean}
   */
  async terminate(agentId, reason) {
    const agent = this.agents.get(agentId)
    if (!agent) return false

    agent.engine.abort()
    this.agents.delete(agentId)
    return true
  }

  /**
   * 强制杀死
   * @param {string} agentId
   * @returns {boolean}
   */
  async kill(agentId) {
    return this.terminate(agentId, 'killed')
  }

  /**
   * 检查是否活跃
   * @param {string} agentId
   * @returns {boolean}
   */
  async isActive(agentId) {
    return this.agents.has(agentId)
  }

  /**
   * 获取所有活跃的 agent
   * @returns {string[]}
   */
  getActiveAgents() {
    return Array.from(this.agents.keys())
  }
}

/**
 * 选择后端
 * @returns {Promise<InProcessBackend>}
 */
export async function selectBackend() {
  return new InProcessBackend()
}

export async function createBackendPermissionContext(config = {}, cwd = process.cwd(), runtimeConfig = {}) {
  if (config.permissionCtx) return config.permissionCtx

  const { PermissionContext } = await import('../services/permission.mjs')
  return new PermissionContext(
    config.permissionMode || runtimeConfig.permissionMode || 'default',
    {
      cwd,
      permission: config.permission || config.permissionConfig || runtimeConfig.permission,
      allowedDirectories: config.allowedDirectories || runtimeConfig.allowedDirectories || [],
      confirmPermission: config.confirmPermission,
    },
  )
}
