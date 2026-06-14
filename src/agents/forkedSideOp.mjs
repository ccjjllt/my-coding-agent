// ============================================================
// Forked Side-Ops（P2.4）— 缓存高效的后台操作
//
// 对标 cc-haha 的 runForkedAgent。后台操作（记忆提取、dream、distill、verify）
// 此前各自独立创建 LLM 客户端、独立发请求，无法复用父引擎的 prompt cache 前缀。
//
// 本模块提供 forkedSideOp：基于父引擎的 provider/model 配置派生一个轻量查询，
// 复用同一 provider（共享 cache 前缀），用 AbortController 隔离，失败不阻断主流程。
//
// 核心价值：后台操作复用父级 cache 前缀，减少重复 token 计费；隔离失败；
// 统一的后台任务生命周期管理。
// ============================================================

import { query } from '../query/query.mjs'

/**
 * 运行一个 forked side-op：基于父引擎配置派生一个轻量 LLM 查询。
 *
 * @param {object} params
 * @param {object} params.parentEngine - 父 QueryEngine（提供 provider/model/providerKey/runtimeConfig）
 * @param {string} params.prompt - side-op 的用户提示
 * @param {string} [params.systemPrompt] - side-op 的系统提示（默认轻量摘要器）
 * @param {Array} [params.parentMessages] - 注入的父上下文消息（可选，复用 cache 前缀）
 * @param {number} [params.maxTokens=2048] - 最大输出 token
 * @param {AbortSignal} [params.signal] - 中断信号
 * @param {Array} [params.tools=[]] - 工具列表（默认空，side-op 通常不调工具）
 * @returns {Promise<{text: string, ok: boolean, error?: string}>}
 */
export async function forkedSideOp({
  parentEngine,
  prompt,
  systemPrompt = 'You are a concise background assistant. Complete the task and return a clear result.',
  parentMessages = [],
  maxTokens = 2048,
  signal,
  tools = [],
}) {
  if (!parentEngine) {
    return { text: '', ok: false, error: 'no parent engine provided' }
  }

  // 复用父引擎的 provider 配置（共享 cache 前缀）
  const messages = [
    ...parentMessages,
    { role: 'user', content: [{ type: 'text', text: prompt }] },
  ]

  let text = ''
  try {
    for await (const ev of query({
      messages,
      systemPrompt,
      tools,
      providerKey: parentEngine.providerKey,
      model: parentEngine.model,
      maxTokens,
      provider: parentEngine.provider,
      signal,
    })) {
      if (ev.type === 'text_delta') {
        text += ev.data.text
      } else if (ev.type === 'aborted') {
        return { text, ok: false, error: 'aborted' }
      }
    }
    return { text, ok: true }
  } catch (err) {
    // side-op 失败不阻断主流程，返回错误信息
    return { text, ok: false, error: err?.message || String(err) }
  }
}

/**
 * 批量运行多个 forked side-op（并行），收集所有结果。
 * 单个失败不影响其它。适合"多角度验证"场景。
 *
 * @param {Array<object>} ops - forkedSideOp 参数数组
 * @returns {Promise<Array<{text: string, ok: boolean, error?: string}>>}
 */
export async function forkedSideOps(ops) {
  if (!Array.isArray(ops) || ops.length === 0) return []
  return Promise.all(ops.map(op => forkedSideOp(op).catch(err => ({
    text: '', ok: false, error: err?.message || String(err),
  }))))
}

/**
 * 典型 side-op：从对话片段中提取可沉淀记忆（复用父 cache 前缀）。
 */
export async function extractMemorySideOp(parentEngine, conversationSnippet, signal) {
  const result = await forkedSideOp({
    parentEngine,
    prompt: `Extract durable, reusable facts from this conversation snippet. Return JSON: {"facts": ["..."], "decisions": ["..."], "rules": ["..."]}. Only DURABLE knowledge, drop ephemeral chatter.\n\n${conversationSnippet}`,
    systemPrompt: 'You distill durable knowledge from conversations. Return only valid JSON.',
    maxTokens: 1500,
    signal,
  })
  if (!result.ok) return result
  // 尝试解析 JSON
  try {
    const parsed = JSON.parse(result.text.replace(/```json\n?|\n?```/g, '').trim())
    return { ...result, parsed }
  } catch {
    return { ...result, parsed: null }
  }
}
