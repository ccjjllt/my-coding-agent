// ============================================================
// 协议翻译层（P2.1）— 双向 Anthropic ⇄ OpenAI Chat 转换
//
// 设计对标 cc-haha 的 src/server/proxy/transform/。让 agent loop 对 provider
// 无感：engine 始终产出 Anthropic 协议的 messages/tools/system，翻译层在边界
// 把它转成目标 provider 的格式（OpenAI Chat Completions 或原生 Anthropic）。
//
// 本模块只做"纯数据结构翻译"，不发起网络请求——便于单元测试，且既能被
// 进程内代理直接调用，也能被 HTTP 代理 handler 调用。
// ============================================================

import { assertSafeToolName, assertSafeToolUseId } from '../utils/extensionNames.mjs'

// ---------- Anthropic → OpenAI Chat ----------

/**
 * 把 Anthropic 协议的 messages 转成 OpenAI Chat Completions 的 messages。
 *
 * Anthropic 形态：
 *   system: string | [{type:'text', text}]（本模块统一接收 string）
 *   user message.content: [{type:'text',text} | {type:'tool_result',tool_use_id,content}]
 *   assistant message.content: [{type:'text',text} | {type:'tool_use',id,name,input}]
 *
 * OpenAI 形态：
 *   {role:'system'|'user'|'assistant'|'tool', content, tool_calls?, tool_call_id?}
 *
 * @param {string} systemPrompt
 * @param {Array} anthropicMessages
 * @returns {Array} openaiMessages
 */
export function anthropicToOpenAIMessages(systemPrompt, anthropicMessages) {
  const out = []
  if (systemPrompt) {
    out.push({ role: 'system', content: systemPrompt })
  }
  for (const msg of anthropicMessages || []) {
    if (msg.role === 'assistant') {
      const textParts = []
      const toolCalls = []
      for (const block of msg.content || []) {
        if (block.type === 'text') {
          textParts.push(block.text || '')
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: {
              name: block.name,
              arguments: typeof block.input === 'string' ? block.input : JSON.stringify(block.input ?? {}),
            },
          })
        }
      }
      out.push({
        role: 'assistant',
        content: textParts.join('\n') || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      })
    } else if (msg.role === 'user') {
      // tool_result 块要转成独立的 tool role 消息
      const textContent = []
      for (const block of msg.content || []) {
        if (block.type === 'text') {
          textContent.push(block.text)
        } else if (block.type === 'tool_result') {
          out.push({
            role: 'tool',
            tool_call_id: block.tool_use_id,
            content: typeof block.content === 'string'
              ? block.content
              : JSON.stringify(block.content ?? {}),
          })
        }
      }
      if (textContent.length) {
        out.push({ role: 'user', content: textContent.join('\n') })
      }
    }
  }
  return out
}

/**
 * 把 Anthropic 工具定义转成 OpenAI function-calling 工具定义。
 * @param {Array} anthropicTools - [{name, description, input_schema}]
 * @returns {Array} openaiTools - [{type:'function', function:{name,description,parameters}}]
 */
export function anthropicToOpenAITools(anthropicTools) {
  if (!anthropicTools || !anthropicTools.length) return []
  return anthropicTools.map(tool => {
    assertSafeToolName(tool?.name, 'Tool name')
    return {
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description || '',
        parameters: tool.inputSchema || tool.input_schema || { type: 'object', properties: {} },
      },
    }
  })
}

// ---------- OpenAI Chat → Anthropic ----------

/**
 * 把 OpenAI Chat Completions 的非流式 response.choices[0].message 转成
 * Anthropic assistant message（含 content blocks）。
 *
 * @param {object} openaiMessage - {role:'assistant', content, tool_calls?}
 * @param {object} [usage] - {prompt_tokens, completion_tokens, total_tokens}
 * @returns {{content: Array, model: string, stop_reason: string, usage: object}}
 */
export function openAIToAnthropicMessage(openaiMessage, usage) {
  const content = []
  if (openaiMessage.content) {
    content.push({ type: 'text', text: openaiMessage.content })
  }
  if (Array.isArray(openaiMessage.tool_calls)) {
    for (const call of openaiMessage.tool_calls) {
      assertSafeToolUseId(call.id, 'Tool call id')
      assertSafeToolName(call.function?.name, 'Tool call name')
      let input = {}
      try { input = JSON.parse(call.function?.arguments || '{}') } catch { input = {} }
      content.push({
        type: 'tool_use',
        id: call.id,
        name: call.function?.name,
        input,
      })
    }
  }
  return {
    content,
    stop_reason: openaiMessage.finish_reason === 'tool_calls' ? 'tool_use' : 'end_turn',
    usage: {
      input_tokens: usage?.prompt_tokens ?? 0,
      output_tokens: usage?.completion_tokens ?? 0,
    },
  }
}

/**
 * 把 OpenAI stop_reason 映射成 Anthropic stop_reason。
 */
export function openAIToAnthropicStopReason(openaiFinishReason) {
  switch (openaiFinishReason) {
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    case 'length':
      return 'max_tokens'
    case 'stop':
    case null:
    case undefined:
      return 'end_turn'
    default:
      return 'end_turn'
  }
}

// ---------- Anthropic → Anthropic（透传，但保证 system 是数组形态）----------

/**
 * 规范化 Anthropic 请求：确保 system 是数组形态（部分第三方网关只接受数组）。
 * 已在 providers.mjs 的 createAnthropicStream 内实现，这里抽出供代理复用。
 */
export function normalizeAnthropicSystem(systemPrompt) {
  if (!systemPrompt) return undefined
  if (Array.isArray(systemPrompt)) return systemPrompt
  return [{ type: 'text', text: systemPrompt }]
}
