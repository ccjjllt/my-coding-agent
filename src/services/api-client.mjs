// ============================================================
// 模块 3: API 客户端 — 流式调用 LLM
// ============================================================

import Anthropic from '@anthropic-ai/sdk'
import { assertSafeToolName, assertSafeToolUseId } from '../utils/extensionNames.mjs'

/**
 * 创建 Anthropic 客户端
 */
export function createClient(apiKey) {
  return new Anthropic({ apiKey })
}

/**
 * 将工具定义转为 API 格式
 */
export function toolsToAPISchema(tools) {
  return tools.map(tool => {
    assertSafeToolName(tool?.name, 'Tool name')
    return {
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }
  })
}

function assertSafeToolUseHistory(messages) {
  for (const msg of messages || []) {
    for (const block of msg.content || []) {
      if (block?.type === 'tool_use') {
        assertSafeToolUseId(block.id, 'Tool use history id')
        assertSafeToolName(block.name, 'Tool use history name')
      } else if (block?.type === 'tool_result') {
        assertSafeToolUseId(block.tool_use_id, 'Tool result history id')
      }
    }
  }
}

/**
 * 流式调用 Claude API
 * @returns {AsyncGenerator<{type: string, data: any}>}
 */
export async function* streamQuery({
  client,
  messages,
  systemPrompt,
  tools,
  model = 'claude-sonnet-4-20250514',
  maxTokens = 8192,
  signal,
}) {
  assertSafeToolUseHistory(messages)
  const apiTools = toolsToAPISchema(tools)

  const stream = await client.messages.stream({
    model,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages,
    tools: apiTools,
  }, { signal })

  let currentContent = []
  let currentRole = 'assistant'

  for await (const event of stream) {
    if (signal?.aborted) {
      yield { type: 'aborted', data: null }
      return
    }

    switch (event.type) {
      case 'content_block_start':
        if (event.content_block.type === 'text') {
          yield { type: 'text_start', data: { text: '' } }
        } else if (event.content_block.type === 'tool_use') {
          assertSafeToolUseId(event.content_block.id, 'Provider tool use id')
          assertSafeToolName(event.content_block.name, 'Provider tool use name')
          yield {
            type: 'tool_use_start',
            data: {
              id: event.content_block.id,
              name: event.content_block.name,
              input: {},
            },
          }
        }
        break

      case 'content_block_delta':
        if (event.delta.type === 'text_delta') {
          yield { type: 'text_delta', data: { text: event.delta.text } }
        } else if (event.delta.type === 'input_json_delta') {
          yield { type: 'input_json_delta', data: { partial: event.delta.partial_json } }
        }
        break

      case 'content_block_stop':
        yield { type: 'content_block_stop', data: null }
        break

      case 'message_stop':
        yield { type: 'message_stop', data: null }
        break

      case 'message_delta':
        if (event.delta.stop_reason) {
          yield { type: 'stop', data: { reason: event.delta.stop_reason } }
        }
        break
    }
  }

  // 获取最终消息
  const finalMessage = await stream.finalMessage()
  yield { type: 'message_complete', data: finalMessage }
}
