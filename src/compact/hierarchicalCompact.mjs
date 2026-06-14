// ============================================================
// HierarchicalCompact - 分层压缩与跨会话沉淀
//
// 对标"持久记忆与无限上下文"：现有 compactConversation 是"一刀切"
// （近 12 轮逐字 + 早期整体摘要），累积的 compactSummary 会随对话
// 无限增长，最终成为新的上下文瓶颈。
//
// 本模块提供"分层沉淀"机制：
//   recent 层（近 N 轮）  → 逐字保留（由 compactConversation 处理）
//   middle 层（中段）     → 摘要（由 compactConversation 处理）
//   far 层（累积摘要）    → 提炼成结构化事实，沉淀到 MEMORY.md，
//                          从对话上下文中移除，实现"无限上下文承载"
//
// 触发条件：累积 compactSummary 超过阈值（默认 6000 tokens）时，
// 把最旧的一段提炼沉淀，保留最新摘要。这样：
// - 跨会话复用：沉淀的事实进入 MEMORY.md，下个会话通过 recall 自动取回
// - 单会话无限：compactSummary 不再无限增长，而是周期性瘦身
// ============================================================

import { estimateTokens, truncateToEstimatedTokens } from '../query/tokenCounter.mjs'

// 累积摘要超过此 token 数时触发沉淀
export const PRECIPITATE_THRESHOLD_TOKENS = 6000
// 沉淀后保留的最新摘要 token 数
export const KEEP_RECENT_SUMMARY_TOKENS = 2000

const PRECIPITATE_SYSTEM = [
  'You distill an old conversation summary into durable, reusable facts.',
  'These facts will be stored in MEMORY.md and recalled across future sessions.',
  'Return a single JSON object (no markdown, no prose):',
  '{',
  '  "rules": ["<actionable project rules discovered>"],',
  '  "decisions": ["<key decisions and their rationale>"],',
  '  "facts": ["<important durable facts: architecture, gotchas, file paths>"],',
  '  "remaining": "<a compressed version of the most recent part of the summary, under 300 words>"',
  '}',
  'Rules: only extract DURABLE, reusable knowledge; drop ephemeral/task-specific chatter;',
  'each array item is one short sentence; "remaining" preserves continuity for the current session.',
].join('\n')

/**
 * 判断累积摘要是否需要沉淀。
 * @param {string} compactSummary
 * @param {number} [threshold]
 * @returns {boolean}
 */
export function shouldPrecipitate(compactSummary, threshold = PRECIPITATE_THRESHOLD_TOKENS) {
  if (!compactSummary || typeof compactSummary !== 'string') return false
  return estimateTokens(compactSummary) >= threshold
}

/**
 * 把累积摘要沉淀到 MEMORY.md，返回精简后的 compactSummary。
 *
 * @param {object} options
 * @param {string} options.compactSummary   当前累积摘要
 * @param {string} options.memDir           .chovy/memory 目录
 * @param {object} options.llm              LLM 客户端（需 generateJson）
 * @param {string} [options.projectName]    项目名（写入记忆标题）
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{precipitated: boolean, newSummary: string, added: number, error?: string, facts?: object}>}
 */
export async function precipitateToMemory({ compactSummary, memDir, llm, projectName, signal } = {}) {
  if (!shouldPrecipitate(compactSummary)) {
    return { precipitated: false, newSummary: compactSummary || '', added: 0 }
  }
  if (!llm || typeof llm.generateJson !== 'function') {
    return { precipitated: false, newSummary: compactSummary || '', added: 0, error: 'no llm client' }
  }

  let distilled = null
  try {
    distilled = await llm.generateJson(
      `Project: ${projectName || '(unnamed)'}\n\nOld conversation summary to distill:\n\n${compactSummary}`,
      { system: PRECIPITATE_SYSTEM, maxTokens: 1500, signal },
    )
  } catch (err) {
    return { precipitated: false, newSummary: compactSummary, added: 0, error: `llm failed: ${err?.message || err}` }
  }

  if (!distilled || typeof distilled !== 'object') {
    return { precipitated: false, newSummary: compactSummary, added: 0, error: 'llm returned no json' }
  }

  // 把提炼出的事实写入 MEMORY.md（跨会话复用）
  const facts = {
    rules: Array.isArray(distilled.rules) ? distilled.rules.map(String) : [],
    decisions: Array.isArray(distilled.decisions) ? distilled.decisions.map(String) : [],
    facts: Array.isArray(distilled.facts) ? distilled.facts.map(String) : [],
  }
  const added = facts.rules.length + facts.decisions.length + facts.facts.length

  try {
    await writePrecipitatedMemory(memDir, facts, projectName)
  } catch (err) {
    return { precipitated: false, newSummary: compactSummary, added: 0, error: `memory write failed: ${err?.message || err}` }
  }

  // 精简后的 compactSummary：用 distilled.remaining（最新连续性）替代整个旧摘要
  const remaining = typeof distilled.remaining === 'string' && distilled.remaining.trim()
    ? distilled.remaining
    : truncateToEstimatedTokens(compactSummary, KEEP_RECENT_SUMMARY_TOKENS)
  return { precipitated: true, newSummary: remaining, added, facts }
}

async function writePrecipitatedMemory(memDir, facts, projectName) {
  const { join } = await import('path')
  const { mkdir, appendFile } = await import('fs/promises')
  const { atomicWriteFile } = await import('../memory/atomicWrite.mjs')

  await mkdir(memDir, { recursive: true })
  const lines = []
  const stamp = new Date().toISOString()
  lines.push(`---`)
  lines.push(`description: precipitated conversation facts (${stamp})`)
  lines.push(`type: knowledge`)
  lines.push(`source: hierarchical-compact`)
  lines.push(`project: ${projectName || ''}`)
  lines.push(`---`)
  lines.push('')
  if (facts.rules.length) {
    lines.push('## Rules')
    for (const r of facts.rules) lines.push(`- ${r}`)
    lines.push('')
  }
  if (facts.decisions.length) {
    lines.push('## Decisions')
    for (const d of facts.decisions) lines.push(`- ${d}`)
    lines.push('')
  }
  if (facts.facts.length) {
    lines.push('## Facts')
    for (const f of facts.facts) lines.push(`- ${f}`)
    lines.push('')
  }
  const filename = `precipitated-${stamp.replace(/[:.]/g, '-')}.md`
  await atomicWriteFile(join(memDir, filename), lines.join('\n'), 'utf-8')
}
