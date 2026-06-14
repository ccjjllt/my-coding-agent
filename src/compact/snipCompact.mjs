// ============================================================
// SnipCompact（P2.3）— 超长会话中段裁剪
//
// 对标 cc-haha 的 snipCompact.ts。当会话超过一定轮数（默认 80 轮），中段
// 连续的 tool_use/tool_result 对占大量上下文且时效性低。snipCompact 裁剪
// 中段，保留首尾 + 中段摘要锚点，处理"僵尸消息"（无后续引用的旧 tool 块）。
//
// 与 microCompact 区别：microCompact 按"工具类型"裁剪单个 tool_result 内容；
// snipCompact 按"位置"裁剪整段中段消息（消息级，非内容级）。
// ============================================================

import { estimateTokens } from '../query/tokenCounter.mjs'

/** 触发 snip 的最小轮数（每轮≈user+assistant 配对） */
const DEFAULT_MIN_TURNS = 80

/** snip 时保留的最近轮数（尾部不动） */
const DEFAULT_KEEP_RECENT_TURNS = 20

/** snip 时保留的首部轮数（开头不动，含初始上下文） */
const DEFAULT_KEEP_HEAD_TURNS = 4

/**
 * 对超长会话进行中段裁剪。
 *
 * 策略：保留首部 N 轮 + 尾部 M 轮，中段替换为一条摘要消息
 * `[snipped K turns (X tokens) — middle of conversation compacted]`。
 *
 * @param {object[]} messages
 * @param {object} [options]
 * @param {number} [options.minTurns=80] - 低于此轮数不触发 snip
 * @param {number} [options.keepRecentTurns=20] - 保留尾部轮数
 * @param {number} [options.keepHeadTurns=4] - 保留首部轮数
 * @returns {{messages: object[], snipped: boolean, removedTurns: number, savedTokens: number}}
 */
export function snipCompact(messages, options = {}) {
  const minTurns = options.minTurns ?? DEFAULT_MIN_TURNS
  const keepRecent = options.keepRecentTurns ?? DEFAULT_KEEP_RECENT_TURNS
  const keepHead = options.keepHeadTurns ?? DEFAULT_KEEP_HEAD_TURNS

  if (!Array.isArray(messages)) return { messages: [], snipped: false, removedTurns: 0, savedTokens: 0 }

  // 估算轮数（每轮≈2条消息：user+assistant）
  const estimatedTurns = Math.ceil(messages.length / 2)
  if (estimatedTurns < minTurns) {
    return { messages, snipped: false, removedTurns: 0, savedTokens: 0 }
  }

  // 保留首部 keepHead 轮 + 尾部 keepRecent 轮
  const headMsgCount = keepHead * 2
  const tailMsgCount = keepRecent * 2

  if (messages.length <= headMsgCount + tailMsgCount) {
    return { messages, snipped: false, removedTurns: 0, savedTokens: 0 }
  }

  const head = messages.slice(0, headMsgCount)
  const middle = messages.slice(headMsgCount, messages.length - tailMsgCount)
  const tail = messages.slice(messages.length - tailMsgCount)

  // 估算中段 token
  let middleTokens = 0
  let middleToolResults = 0
  for (const msg of middle) {
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'tool_result') {
          middleToolResults++
          if (typeof block.content === 'string') {
            middleTokens += estimateTokens(block.content)
          }
        } else if (block.type === 'text' && typeof block.text === 'string') {
          middleTokens += estimateTokens(block.text)
        }
      }
    }
  }

  const removedTurns = Math.ceil(middle.length / 2)
  const snipMarker = {
    role: 'user',
    content: [{
      type: 'text',
      text: `[snipped ${removedTurns} turns (~${middleTokens} tokens, ${middleToolResults} tool results) — middle of conversation compacted to save context. Recent turns preserved below.]`,
    }],
  }

  return {
    messages: [...head, snipMarker, ...tail],
    snipped: true,
    removedTurns,
    savedTokens: Math.max(0, middleTokens - estimateTokens(snipMarker.content[0].text)),
  }
}

/**
 * 判断会话是否应触发 snip（供 reactive 触发器使用）。
 */
export function shouldSnip(messages, options = {}) {
  const minTurns = options.minTurns ?? DEFAULT_MIN_TURNS
  const estimatedTurns = Math.ceil((messages?.length || 0) / 2)
  return estimatedTurns >= minTurns
}
