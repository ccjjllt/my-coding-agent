// ============================================================
// query() — 核心查询函数
//
// 输入: messages + systemPrompt + tools
// 输出: AsyncGenerator 事件流
//
// 流程:
//   1. 计算 Token 数量
//   2. 调用 streamWithProvider()（API 请求）
//   3. 处理流式响应
//   4. 提取 tool_use / text 块
//   5. 返回最终结果
// ============================================================

import { streamWithProvider } from '../services/providers.mjs'
import { estimateMessagesTokens } from './tokenCounter.mjs'
import { createAssistantMessage } from './messageUtils.mjs'

/**
 * 核心查询函数
 *
 * @param {Object} params
 * @param {Array} params.messages - 规范化后的 API 消息
 * @param {string} params.systemPrompt - 系统提示词
 * @param {Array} params.tools - 工具列表
 * @param {string} params.providerKey - 提供商 key
 * @param {string} params.model - 模型名
 * @param {number} params.maxTokens - 最大输出 token
 * @param {Object} params.provider - 提供商配置
 *
 * @yields {{ type: string, data: any }} 流式事件
 *
 * @returns {{ assistantMessage, toolUseBlocks, stopReason, usage }}
 */
export async function* query({ messages, systemPrompt, tools, providerKey, model, maxTokens, provider }) {
  // 1. Token 预估
  const inputTokens = estimateMessagesTokens(messages)

  // 2. 调用 API（流式）
  let currentText = ''
  let currentToolUse = null
  const toolUseBlocks = []
  let stopReason = null
  let usage = null

  for await (const event of streamWithProvider({
    providerKey,
    model,
    messages,
    systemPrompt,
    tools,
    maxTokens,
    provider,
  })) {
    switch (event.type) {
      case 'text_start':
        currentText = ''
        break

      case 'text_delta':
        currentText += event.data.text
        yield { type: 'text_delta', data: event.data }
        break

      case 'tool_use_start':
        currentToolUse = { id: event.data.id, name: event.data.name, input: '' }
        yield { type: 'tool_use_start', data: event.data }
        break

      case 'input_json_delta':
        if (currentToolUse) currentToolUse.input += event.data.partial
        break

      case 'content_block_stop':
        if (currentToolUse) {
          try {
            currentToolUse.input = JSON.parse(currentToolUse.input || '{}')
          } catch {
            currentToolUse.input = {}
          }
          toolUseBlocks.push(currentToolUse)
          currentToolUse = null
        }
        break

      case 'stop':
        stopReason = event.data.reason
        break

      case 'usage':
        usage = event.data
        yield { type: 'usage', data: event.data }
        break

      case 'message_complete':
        // 消息完成，但不在此处构建（下面统一处理）
        break

      case 'aborted':
        yield { type: 'aborted', data: null }
        return
    }
  }

  // 3. 构建助手消息
  const content = []
  if (currentText) content.push({ type: 'text', text: currentText })
  for (const tb of toolUseBlocks) {
    content.push({ type: 'tool_use', id: tb.id, name: tb.name, input: tb.input })
  }

  const assistantMessage = content.length > 0
    ? createAssistantMessage(content)
    : null

  // 4. 返回完整结果
  return {
    assistantMessage,
    toolUseBlocks,
    stopReason,
    usage,
    inputTokens,
    outputTokens: usage?.output_tokens || 0,
  }
}
