// ============================================================
// ToolContext �?工具执行上下�?// 为自定义工具提供会话上下文信�?// ============================================================

import { EventEmitter } from 'events'

/**
 * 工具上下
   * @typedef {Object} ToolContext
 * @property {string} agent - 当前代理名称
 * @property {string} sessionID - 会话 ID
 * @property {string} messageID - 消息 ID
 * @property {string} directory - 工作目录
 * @property {string} worktree - Git worktree 根目�? */

/**
 * 创建工具上下
   * @param {object} options - 选项
 * @returns {ToolContext}
 */
export function createToolContext(options = {}) {
  return {
    agent: options.agent || 'build',
    sessionID: options.sessionID || '',
    messageID: options.messageID || '',
    directory: options.directory || process.cwd(),
    worktree: options.worktree || options.directory || process.cwd(),
  }
}

/**
 * 工具执行
   * - 管理自定义工具的执行
 * - 提供上下文注
   * - 处理工具结果
 */
export class ToolExecutor extends EventEmitter {
  constructor(options = {}) {
    super()
    this.loader = options.loader
    this.context = createToolContext(options.context)
  }

  /**
   * 执行工具
   * @param {string} toolName - 工具名称
   * @param {object} input - 输入参数
   * @returns {Promise<{ output: string, isError?: boolean, toolName: string }>}
   */
  async execute(toolName, input) {
    const tool = this.loader.loadTool ? null : null // 需要从注册表获�?
    this.emit('executing', { name: toolName, input })

    try {
      // 验证输入
      const validation = this.loader.validateInput(tool, input)
      if (!validation.valid) {
        const error = `Validation error: ${validation.errors.join(', ')}`
        this.emit('error', { name: toolName, error })
        return { output: error, isError: true, toolName }
      }

      // 执行工具
      const result = await this.loader.execute(tool, validation.data, this.context)
      this.emit('executed', { name: toolName, result })
      return { ...result, toolName }
    } catch (err) {
      const error = `Error: ${err.message}`
      this.emit('error', { name: toolName, error })
      return { output: error, isError: true, toolName }
    }
  }

  /**
   * 获取上下�?   */
  getContext() {
    return { ...this.context }
  }

  /**
   * 更新上下�?   */
  updateContext(updates) {
    Object.assign(this.context, updates)
    this.emit('contextUpdate', this.context)
  }
}
