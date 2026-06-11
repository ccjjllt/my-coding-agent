// ============================================================
// 消息类型定义
// ============================================================

/**
 * @typedef {Object} UserMessage
 * @property {'user'} type
 * @property {string} role - 'user'
 * @property {Array<TextBlock|ToolResultBlock>} content
 */

/**
 * @typedef {Object} AssistantMessage
 * @property {'assistant'} type
 * @property {string} role - 'assistant'
 * @property {Array<TextBlock|ToolUseBlock>} content
 */

/**
 * @typedef {Object} SystemMessage
 * @property {'system'} type
 * @property {string} content
 */

/**
 * @typedef {Object} TextBlock
 * @property {'text'} type
 * @property {string} text
 */

/**
 * @typedef {Object} ToolUseBlock
 * @property {'tool_use'} type
 * @property {string} id
 * @property {string} name
 * @property {Object} input
 */

/**
 * @typedef {Object} ToolResultBlock
 * @property {'tool_result'} type
 * @property {string} tool_use_id
 * @property {string|Array<{type: 'text', text: string}>} content
 * @property {boolean} [is_error]
 */

/**
 * 创建用户消息
 */
export function createUserMessage(content) {
  return {
    type: 'user',
    role: 'user',
    content: typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : content,
  }
}

/**
 * 创建助手消息
 */
export function createAssistantMessage(content) {
  return {
    type: 'assistant',
    role: 'assistant',
    content,
  }
}

/**
 * 创建工具结果消息
 */
export function createToolResultMessage(toolUseId, content, isError = false) {
  return {
    type: 'user',
    role: 'user',
    content: [{
      type: 'tool_result',
      tool_use_id: toolUseId,
      content: typeof content === 'string' ? content : JSON.stringify(content),
      is_error: isError,
    }],
  }
}

/**
 * 将内部消息转为 API 格式
 */
export function toAPIMessage(msg) {
  if (msg.type === 'system') {
    return null // system prompt 单独处理
  }
  return {
    role: msg.role,
    content: msg.content,
  }
}
