// ============================================================
// MicroCompact（P2.3）— 按工具类型裁剪旧 tool_result
//
// 对标 cc-haha 的 microCompact.ts。现有 partialCompact 只做"一刀切"的大小截断
// （>10K tokens 的 tool_result 截断到 10K）。microCompact 更精细：
//   - 按"消息年龄"（在历史中的位置）判断：只裁剪 N 轮之前的旧 tool_result
//   - 按工具类型决定裁剪策略：高产出工具（Read/Bash/Grep/Glob/WebSearch/WebFetch）
//     的旧结果压缩为一行摘要，保留关键发现；低产出工具（AskUserQuestion/TodoWrite）原样保留
//   - 已被 partialCompact 截断过的结果（含 truncated 标记）不再二次处理
//
// 与现有 autoCompact/hierarchicalCompact 协同：
//   micro/snip 是轻量高频（每工具批后），autoCompact 是重量低频（阈值触发），
//   hierarchical 是跨会话沉淀。
// ============================================================

import { estimateTokens } from '../query/tokenCounter.mjs'

/** 高产出工具：旧结果体积大且时效性低，适合裁剪为摘要 */
const HIGH_OUTPUT_TOOLS = new Set([
  'Read', 'FileRead', 'Bash', 'Grep', 'Glob', 'WebSearch', 'WebFetch',
  'LSP', 'Agent', 'Coordinator',
])

/** 触发裁剪的最小 token 阈值（小于此值的 tool_result 不值得裁剪） */
const MIN_COMPACT_TOKENS = 2000

/** 默认裁剪年龄：N 轮之前的 tool_result 才裁剪 */
const DEFAULT_MIN_AGE_TURNS = 6

/**
 * 判断一个 tool_result 是否已被截断过（含 truncated 标记）。
 */
function isAlreadyTruncated(content) {
  return typeof content === 'string' && /\[\.\.\.truncated/.test(content)
}

/**
 * 从 tool_result 内容中提取关键发现（首行 + 含关键词的行）。
 * 启发式：取前几行 + 含 error/warning/found/match/defined/export 等关键词的行。
 */
function extractKeyFinding(content, maxLines = 3) {
  const lines = content.split(/\r?\n/).filter(l => l.trim())
  if (lines.length === 0) return '(empty result)'
  const findings = []
  // 首行通常是最相关的（文件头、命令输出开头）
  findings.push(lines[0])
  // 含关键词的行
  const keywordRe = /\b(error|warning|found|match|defined|export|fail|pass|✓|✗|deprecated)\b/i
  for (const line of lines.slice(1)) {
    if (findings.length >= maxLines) break
    if (keywordRe.test(line) && line.length < 200) findings.push(line.trim())
  }
  return findings.join(' | ').slice(0, 300)
}

/**
 * 按工具类型裁剪旧 tool_result。
 *
 * @param {object[]} messages - 完整消息历史
 * @param {object} [options]
 * @param {number} [options.minAgeTurns=6] - 多少"轮"之前的 tool_result 才裁剪
 * @param {number} [options.minTokens=2000] - tool_result 体积阈值
 * @returns {{messages: object[], compacted: number, savedTokens: number}}
 *   compacted = 被裁剪的 tool_result 数；savedTokens = 估算释放的 token
 */
export function microCompact(messages, options = {}) {
  const minAgeTurns = options.minAgeTurns ?? DEFAULT_MIN_AGE_TURNS
  const minTokens = options.minTokens ?? MIN_COMPACT_TOKENS

  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: messages || [], compacted: 0, savedTokens: 0 }
  }

  // 计算"截止索引"：保留最后 minAgeTurns 轮（user→assistant 配对）不裁剪
  // 简化：按消息数估算，每轮约 2 条消息（user+assistant），保留最后 minAgeTurns*2 条
  const recentCutoff = Math.max(0, messages.length - minAgeTurns * 2)

  let compacted = 0
  let savedTokens = 0

  const result = messages.map((msg, msgIdx) => {
    if (msgIdx >= recentCutoff) return msg // 近期消息不动
    if (msg.role !== 'user' || !Array.isArray(msg.content)) return msg

    const newContent = msg.content.map(block => {
      if (block.type !== 'tool_result') return block
      if (typeof block.content !== 'string') return block // 数组态原样保留
      if (isAlreadyTruncated(block.content)) return block // 已截断不二次处理

      const tokens = estimateTokens(block.content)
      if (tokens < minTokens) return block // 体积小不值得裁剪

      // 查找对应的 tool_use 名称（在同轮或前一轮 assistant 消息中）
      const toolName = findToolName(messages, msgIdx, block.tool_use_id)
      if (!toolName || !HIGH_OUTPUT_TOOLS.has(toolName)) return block

      // 裁剪为一行摘要
      const finding = extractKeyFinding(block.content)
      const lineCount = block.content.split(/\r?\n/).length
      const summary = `[${toolName} returned ${lineCount} lines, ~${tokens} tokens, compacted; key: ${finding}]`
      savedTokens += tokens - estimateTokens(summary)
      compacted++
      return { ...block, content: summary }
    })

    return { ...msg, content: newContent }
  })

  return { messages: result, compacted, savedTokens }
}

/**
 * 在历史中查找一个 tool_use_id 对应的工具名。
 * tool_result 在 user 消息中，对应的 tool_use 在其后的 assistant 消息里，
 * 故从 upToIdx 向后（含 upToIdx+1）扫描 assistant 消息的 tool_use 块。
 */
function findToolName(messages, upToIdx, toolUseId) {
  if (!toolUseId) return null
  // 向前找：tool_use 可能在 upToIdx+1 或更后的 assistant 消息
  for (let i = Math.min(upToIdx + 1, messages.length - 1); i < messages.length; i++) {
    const msg = messages[i]
    if (msg?.role !== 'assistant' || !Array.isArray(msg.content)) continue
    for (const block of msg.content) {
      if (block.type === 'tool_use' && block.id === toolUseId) {
        return block.name
      }
    }
  }
  // 兜底：也向后扫（部分历史里 tool_use 可能在 tool_result 之前）
  for (let i = upToIdx; i >= 0; i--) {
    const msg = messages[i]
    if (msg?.role !== 'assistant' || !Array.isArray(msg.content)) continue
    for (const block of msg.content) {
      if (block.type === 'tool_use' && block.id === toolUseId) return block.name
    }
  }
  return null
}
