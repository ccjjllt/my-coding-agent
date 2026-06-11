// ============================================================
// 模块 2: Agent Loop — 核心循环（多提供商版）
// ============================================================

import chalk from 'chalk'
import { streamWithProvider, resolveProvider, findConfiguredProvider, PROVIDERS } from './providers.mjs'

/** 从 provider 对象反查注册表 key */
function findProviderKey(provider) {
  for (const [key, p] of Object.entries(PROVIDERS)) {
    if (p === provider) return key
  }
  return null
}
import { runTools } from './tool-orchestration.mjs'
import { ContextManager } from './context.mjs'
import { buildSystemPrompt } from './system-prompt.mjs'
import { PermissionContext } from './permission.mjs'
import { createUserMessage, createAssistantMessage, toAPIMessage } from '../types/messages.mjs'
import Anthropic from '@anthropic-ai/sdk'

/**
 * Agent Loop — Coding Agent 的核心
 *
 * 流程:
 * 1. 用户输入 → 构建 system prompt + messages
 * 2. 调用 LLM API (streaming) — 自动路由到对应提供商
 * 3. 解析响应
 * 4. 如果有 tool_use → 执行工具 → 追加 tool_result → 继续循环
 * 5. 如果没有 tool_use → 返回（完成）
 */
export class AgentLoop {
  constructor(options) {
    // 解析提供商和模型
    const resolved = resolveProvider(options.model || '')
    // 直接用注册表 key，不做任何转换
    this.providerKey = options.providerKey || resolved.providerKey || findProviderKey(resolved.provider) || 'anthropic'
    this.provider = resolved.provider
    this.model = options.model || resolved.model

    this.tools = options.tools
    this.cwd = options.cwd || process.cwd()
    this.maxTokens = options.maxTokens || 8192
    this.maxTurns = options.maxTurns || 100
    this.permissionCtx = new PermissionContext(options.permissionMode || 'default')
    this.contextManager = new ContextManager({
      maxContextTokens: options.maxContextTokens || this.provider.contextWindow || 120_000,
    })
    this.abortController = null
    this.onEvent = options.onEvent || (() => {})
    this.customPrompt = options.customPrompt

    // 用于压缩的摘要客户端
    this._summarizerModel = options.summarizerModel || this.model
    this._summarizerProviderKey = options.summarizerProviderKey || this.providerKey
  }

  /**
   * 提交用户消息并运行 agent loop
   * @param {string} userInput - 用户输入
   * @returns {AsyncGenerator<{type: string, data: any}>}
   */
  async *run(userInput) {
    this.abortController = new AbortController()
    const context = { cwd: this.cwd, signal: this.abortController.signal }

    // 添加用户消息
    const userMsg = createUserMessage(userInput)
    this.contextManager.addMessage(userMsg)
    yield { type: 'user_message', data: userMsg }

    // 构建 system prompt
    const systemPrompt = await buildSystemPrompt({
      tools: this.tools,
      cwd: this.cwd,
      customPrompt: this.customPrompt,
    })

    yield { type: 'provider_info', data: { provider: this.provider.name, model: this.model } }

    let turnCount = 0

    // ===== 核心 while(true) 循环 =====
    while (turnCount < this.maxTurns) {
      turnCount++
      yield { type: 'turn_start', data: { turn: turnCount } }

      // 检查是否需要压缩
      if (this.contextManager.needsCompaction()) {
        yield { type: 'compact_start', data: null }
        await this.contextManager.compact(async (messages) => {
          const summaryPrompt = `Summarize this conversation concisely, preserving key context:\n${JSON.stringify(messages.map(toAPIMessage).filter(Boolean))}`
          let summary = ''

          for await (const event of streamWithProvider({
            providerKey: this._summarizerProviderKey,
            model: this._summarizerModel,
            messages: [{ role: 'user', content: summaryPrompt }],
            systemPrompt: 'You are a conversation summarizer. Be concise.',
            tools: [],
            maxTokens: 1024,
          })) {
            if (event.type === 'text_delta') summary += event.data.text
          }

          return summary || 'Previous conversation.'
        })
        yield { type: 'compact_end', data: null }
      }

      // 准备消息
      const messages = this.contextManager.getMessages().map(toAPIMessage).filter(Boolean)
      const toolUseBlocks = []
      const assistantMessages = []

      // 流式调用 API（自动路由到对应提供商）
      yield { type: 'api_call_start', data: null }

      let currentText = ''
      let currentToolUse = null
      let stopReason = null

      for await (const event of streamWithProvider({
        providerKey: this.providerKey,
        model: this.model,
        messages,
        systemPrompt,
        tools: this.tools,
        maxTokens: this.maxTokens,
        signal: this.abortController.signal,
      })) {
        switch (event.type) {
          case 'text_start':
            currentText = ''
            break
          case 'text_delta':
            currentText += event.data.text
            yield { type: 'text_delta', data: { text: event.data.text } }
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
          case 'message_complete':
            const content = []
            if (currentText) content.push({ type: 'text', text: currentText })
            for (const tb of toolUseBlocks) {
              content.push({ type: 'tool_use', id: tb.id, name: tb.name, input: tb.input })
            }
            if (content.length > 0) {
              const assistantMsg = createAssistantMessage(content)
              assistantMessages.push(assistantMsg)
              this.contextManager.addMessage(assistantMsg)
            }
            break
          case 'usage':
            yield { type: 'usage', data: event.data }
            break
          case 'aborted':
            yield { type: 'aborted', data: null }
            return
        }
      }

      yield { type: 'api_call_end', data: null }

      // 如果没有 tool_use，说明模型完成了
      if (toolUseBlocks.length === 0) {
        yield { type: 'turn_complete', data: { turn: turnCount, reason: stopReason } }
        return
      }

      // 执行工具
      yield { type: 'tools_start', data: { count: toolUseBlocks.length } }

      for await (const event of runTools(toolUseBlocks, this.tools, context, this.permissionCtx)) {
        if (event.type === 'tool_result') {
          const resultMsg = event.data.message
          this.contextManager.addMessage(resultMsg)
          yield { type: 'tool_result', data: { name: event.data.block.name, result: resultMsg } }
        }
      }

      yield { type: 'turn_complete', data: { turn: turnCount, reason: 'tool_use' } }
    }

    yield { type: 'max_turns_reached', data: { maxTurns: this.maxTurns } }
  }

  /** 中断当前执行 */
  abort() {
    this.abortController?.abort()
  }

  /** 获取消息历史 */
  getMessages() {
    return this.contextManager.getMessages()
  }

  /** 清空对话历史 */
  clearConversation() {
    this.contextManager.clear()
  }

  /** 删除指定轮次 */
  deleteTurn(turnNumber) {
    const messages = this.contextManager.messages
    let turnCount = 0
    const indicesToDelete = []

    for (let i = 0; i < messages.length; i++) {
      if (messages[i].type === 'user' && messages[i].content?.[0]?.type === 'text') {
        turnCount++
        if (turnCount === turnNumber) {
          indicesToDelete.push(i)
          for (let j = i + 1; j < messages.length; j++) {
            if (messages[j].type === 'assistant') {
              indicesToDelete.push(j)
              break
            }
            if (messages[j].type === 'user') break
          }
          break
        }
      }
    }

    if (indicesToDelete.length === 0) return false
    const sorted = indicesToDelete.sort((a, b) => b - a)
    for (const idx of sorted) messages.splice(idx, 1)
    return true
  }

  /** 删除指定索引的消息 */
  deleteMessage(index) {
    const messages = this.contextManager.messages
    if (index < 0 || index >= messages.length) return false
    messages.splice(index, 1)
    return true
  }

  /** 批量删除消息 */
  deleteMessages(indices) {
    const sorted = [...new Set(indices)].sort((a, b) => b - a)
    let deleted = 0
    for (const idx of sorted) {
      if (this.deleteMessage(idx)) deleted++
    }
    return deleted
  }
}
