// ============================================================
// 消息工具函数
// ============================================================

/**
 * 将内部消息转为 API 格式
 */
export function toAPIMessage(msg) {
  if (!msg || msg.type === 'system') return null
  return { role: msg.role, content: msg.content }
}

/**
 * 规范化消息列表用于 API 调用
 * - 过滤 system 消息
 * - 确保 role 正确
 * - 合并连续同角色消息
 */
export function normalizeMessagesForAPI(messages) {
  const apiMessages = []

  for (const msg of messages) {
    const api = toAPIMessage(msg)
    if (!api) continue

    // API 要求消息角色交替出现
    const last = apiMessages[apiMessages.length - 1]
    if (last && last.role === api.role) {
      // 合并连续同角色消息
      if (typeof last.content === 'string' && typeof api.content === 'string') {
        last.content += '\n\n' + api.content
      } else if (Array.isArray(last.content) && Array.isArray(api.content)) {
        last.content.push(...api.content)
      } else {
        apiMessages.push(api)
      }
    } else {
      apiMessages.push(api)
    }
  }

  // 确保第一条是 user 消息
  if (apiMessages.length > 0 && apiMessages[0].role !== 'user') {
    apiMessages.unshift({ role: 'user', content: '(conversation continued)' })
  }

  return apiMessages
}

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
