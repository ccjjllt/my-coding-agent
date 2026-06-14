// ============================================================
// 对话压缩引擎 — 总结早期对话，保留近期上下文
// ============================================================

import { estimateMessagesTokens, estimateTokens, truncateToEstimatedTokens } from '../query/tokenCounter.mjs'
import { recordCompactSuccess, recordCompactFailure } from './autoCompact.mjs'
import { recentTurnMessages } from '../query/turns.mjs'

/**
 * 保留最近的对话轮数（不压缩）
 */
const KEEP_RECENT_TURNS = 12

/**
 * 压缩摘要最大 token 数
 */
const MAX_SUMMARY_TOKENS = 20_000

/**
 * 构建压缩摘要提示词
 *
 * @param {object[]} messages - 要压缩的消息
 * @param {object} options
 * @returns {string}
 */
function buildCompactPrompt(messages, options = {}) {
  const conversationText = messages
    .filter(m => m.role !== 'system')
    .map(m => {
      const role = m.role === 'user' ? 'Human' : 'Assistant'
      let content = ''
      if (typeof m.content === 'string') {
        content = m.content
      } else if (Array.isArray(m.content)) {
        content = m.content
          .filter(b => b.type === 'text')
          .map(b => b.text)
          .join('\n')
      }
      return `${role}: ${truncateToEstimatedTokens(content, options.messagePreviewTokens || 500)}`
    })
    .join('\n\n')

  return `Please produce a concise summary of the conversation so far, focusing on key decisions, code changes, and context needed to continue. Keep the summary under ${MAX_SUMMARY_TOKENS} tokens.

=== CONVERSATION TO SUMMARIZE ===
${conversationText}

=== SUMMARY ===`
}

/**
 * 压缩对话
 *
 * 流程：
 * 1. 保留最近 N 轮对话
 * 2. 将早期对话发送给模型生成摘要
 * 3. 用摘要替换早期对话
 *
 * @param {object[]} messages - 完整消息列表
 * @param {Function} summarizeFn - 摘要生成函数（调用 API）
 * @param {object} [options]
 * @param {number} [options.keepTurns=12] - 保留的最近轮数
 * @returns {{messages: object[], summary: string, tokensBefore: number, tokensAfter: number, freed: number}}
 */
export async function compactConversation(messages, summarizeFn, options = {}) {
  const keepTurns = options.keepTurns || KEEP_RECENT_TURNS
  const autoCompactState = options.autoCompactState || options.state

  // 1. 计算压缩前 token 数
  const tokensBefore = estimateMessagesTokens(messages)

  // 2. 分割消息：系统消息 + 早期消息 + 近期消息
  const systemMessages = messages.filter(m => m.role === 'system')
  const nonSystemMessages = messages.filter(m => m.role !== 'system')

  // 保留最近的 keepTurns 条消息（每轮 = 1 user + 1 assistant）
  const recentMessages = recentTurnMessages(nonSystemMessages, keepTurns)
  const earlyMessages = nonSystemMessages.slice(0, nonSystemMessages.length - recentMessages.length)

  // 如果早期消息太少，不需要压缩
  if (earlyMessages.length <= 2) {
    return {
      messages,
      summary: '',
      tokensBefore,
      tokensAfter: tokensBefore,
      freed: 0,
    }
  }

  // 3. 生成摘要
  let summary = ''
  try {
    const prompt = buildCompactPrompt(earlyMessages)
    summary = await summarizeFn(prompt)

    // 截断过长的摘要
    if (estimateTokens(summary) > MAX_SUMMARY_TOKENS) {
      summary = truncateToEstimatedTokens(summary, MAX_SUMMARY_TOKENS)
    }

    // Q1 修复：空摘要（模型只回 think 标签/流被中断）必须视作失败，否则
    // recordCompactSuccess 会抵消 _autoCompact 里的失败计数，导致熔断器永远
    // 不跳闸、主循环因 tokenCount 未变而无限 continue 烧 API。
    if (!String(summary).trim()) {
      recordCompactFailure(autoCompactState)
      return {
        messages,
        summary: '',
        tokensBefore,
        tokensAfter: tokensBefore,
        freed: 0,
        error: 'empty_summary',
      }
    }

    recordCompactSuccess(autoCompactState)
  } catch (err) {
    recordCompactFailure(autoCompactState)
    // 摘要失败时，保留所有消息
    return {
      messages,
      summary: '',
      tokensBefore,
      tokensAfter: tokensBefore,
      freed: 0,
      error: err.message,
    }
  }

  // 4. 构建新消息列表
  const summaryMessage = {
    role: 'user',
    content: `[Conversation Summary]\n\n${summary}\n\n[End of Summary]\n\nThe conversation above has been summarized. Please continue from where we left off.`,
  }

  const assistantAck = {
    role: 'assistant',
    content: 'I understand the context. How can I help you continue?',
  }

  const newMessages = [
    ...systemMessages,
    summaryMessage,
    assistantAck,
    ...recentMessages,
  ]

  // 5. 计算压缩后 token 数
  const tokensAfter = estimateMessagesTokens(newMessages)
  const freed = tokensBefore - tokensAfter

  return {
    messages: newMessages,
    summary,
    tokensBefore,
    tokensAfter,
    freed,
  }
}

/**
 * 部分压缩 — 只压缩最大的工具结果
 *
 * @param {object[]} messages - 消息列表
 * @param {number} maxResultTokens - 单个工具结果最大 token 数
 * @returns {object[]} 压缩后的消息
 */
export function partialCompact(messages, maxResultTokens = 10_000) {
  return messages.map(msg => {
    if (msg.role !== 'user' || !Array.isArray(msg.content)) return msg

    return {
      ...msg,
      content: msg.content.map(block => {
        if (block.type !== 'tool_result') return block

        // P2-T1 修复：tool_result.content 可能是 Anthropic 规范的 content block 数组
        //（含 image/document），此前用 JSON.stringify 统一转字符串再截断会破坏数组形态，
        // 重放下游假设数组形态的代码会静默丢图片/pdf。仅对字符串态截断，数组态原样保留。
        if (typeof block.content !== 'string') return block

        const content = block.content
        const tokens = estimateTokens(content)

        if (tokens <= maxResultTokens) return block

        // 截断并添加提示
        const marker = `\n\n[...truncated (${tokens} tokens → ${maxResultTokens} tokens)]`
        const truncated = truncateToEstimatedTokens(content, maxResultTokens, marker)
        return {
          ...block,
          content: truncated,
        }
      }),
    }
  })
}

/**
 * 估算压缩后能释放多少 token
 *
 * @param {object[]} messages
 * @param {number} keepTurns
 * @returns {{earlyTokens: number, recentTokens: number, estimatedFreed: number}}
 */
export function estimateCompactSavings(messages, keepTurns = KEEP_RECENT_TURNS) {
  const nonSystemMessages = messages.filter(m => m.role !== 'system')
  const recentMessages = recentTurnMessages(nonSystemMessages, keepTurns)
  const earlyMessages = nonSystemMessages.slice(0, nonSystemMessages.length - recentMessages.length)

  const earlyTokens = estimateMessagesTokens(earlyMessages)
  const recentTokens = estimateMessagesTokens(recentMessages)
  const summaryEstimate = Math.min(earlyTokens * 0.1, MAX_SUMMARY_TOKENS) // 摘要 ≈ 10%

  return {
    earlyTokens,
    recentTokens,
    estimatedFreed: earlyTokens - summaryEstimate,
  }
}
