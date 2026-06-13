// Shared token estimation utilities for runtime context, compaction, and memory budgets.

const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g

/**
 * Estimate token count conservatively enough for mixed English/CJK prompts.
 * English is roughly 1 token / 4 chars; CJK text is closer to 1 token / 1.5 chars.
 */
export function estimateTokens(text) {
  const s = String(text || '')
  if (!s) return 0
  const cjk = (s.match(CJK_RE) || []).length
  const ratio = cjk / s.length
  const charsPerToken = 1.5 + (1 - ratio) * 2.5
  return Math.ceil(s.length / charsPerToken)
}

export function truncateToEstimatedTokens(text, tokenBudget, suffix = '') {
  const source = String(text || '')
  const budget = Math.max(0, Math.floor(Number(tokenBudget) || 0))
  if (!source || budget === 0) return ''
  if (estimateTokens(source) <= budget) return source

  const suffixText = String(suffix || '')
  const suffixTokens = estimateTokens(suffixText)
  const contentBudget = Math.max(0, budget - suffixTokens)
  if (contentBudget === 0) return truncateToEstimatedTokens(suffixText, budget)

  let low = 0
  let high = source.length
  let best = ''
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidate = source.slice(0, mid)
    if (estimateTokens(candidate) <= contentBudget) {
      best = candidate
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return best + suffixText
}

export function estimateMessagesTokens(messages = []) {
  let total = 0
  for (const msg of messages) {
    if (typeof msg?.content === 'string') {
      total += estimateTokens(msg.content)
    } else if (Array.isArray(msg?.content)) {
      for (const block of msg.content) total += estimateBlockTokens(block)
    }
    total += 10
  }
  return total
}

export function estimateBlockTokens(block = {}) {
  switch (block.type) {
    case 'text':
      return estimateTokens(block.text)
    case 'tool_use':
      return estimateTokens(block.name) + estimateTokens(JSON.stringify(block.input || {}))
    case 'tool_result':
      if (typeof block.content === 'string') return estimateTokens(block.content)
      if (Array.isArray(block.content)) return block.content.reduce((sum, b) => sum + estimateBlockTokens(b), 0)
      return estimateTokens(JSON.stringify(block.content))
    case 'image':
    case 'document':
      return 2000
    case 'thinking':
    case 'redacted_thinking':
      return estimateTokens(block.thinking || '')
    default:
      return estimateTokens(JSON.stringify(block))
  }
}

export function getTokenCountFromUsage(usage) {
  if (!usage) return 0
  return (
    (usage.inputTokens || 0) +
    (usage.cacheCreationInputTokens || 0) +
    (usage.cacheReadInputTokens || 0) +
    (usage.outputTokens || 0)
  )
}

function firstNumber(...values) {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return 0
}

export function normalizeUsage(raw) {
  if (!raw) return { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }
  return {
    inputTokens: firstNumber(raw.inputTokens, raw.input_tokens, raw.prompt_tokens, raw.promptTokens),
    outputTokens: firstNumber(raw.outputTokens, raw.output_tokens, raw.completion_tokens, raw.completionTokens),
    cacheReadInputTokens: firstNumber(
      raw.cacheReadInputTokens,
      raw.cache_read_input_tokens,
      raw.cached_tokens,
      raw.promptCacheReadTokens,
      raw.prompt_tokens_details?.cached_tokens,
      raw.input_token_details?.cache_read_input_tokens,
    ),
    cacheCreationInputTokens: firstNumber(
      raw.cacheCreationInputTokens,
      raw.cache_creation_input_tokens,
      raw.cache_creation_tokens,
      raw.promptCacheCreationTokens,
      raw.input_token_details?.cache_creation_input_tokens,
    ),
  }
}

export function tokenCountWithEstimation(messages = []) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg?._usage) {
      return getTokenCountFromUsage(msg._usage) + estimateMessagesTokens(messages.slice(i + 1))
    }
  }
  return estimateMessagesTokens(messages)
}
