// ============================================================
// Arbitrator - judge/arbitrator model that aggregates the outputs
// of multiple worker sub-agents into a single standardized result.
//
// 对标 Claude Code 多智能体协作架构里的"裁判模型聚合机制"：
// N 个 worker 并行产出后，由一个裁判 LLM 把分散的、可能冲突的输出
// 聚合成统一的结构化分析 {decision, confidence, synthesis, ...}。
//
// 设计要点：
// - 可注入 LLM 客户端（测试用 mock），默认用 createLLMClient
// - LLM 失败时降级为启发式聚合（degraded=true），保证可用性
// - 只有一个成功 worker 时直接回显其结论（节省裁判成本）
// - 发布 arbitrator:* 事件，可观测
// ============================================================

import { createLLMClient } from '../services/llmClient.mjs'
import { getEventBus } from '../bus/index.mjs'

// B2 智能门控：全员一致（consensus）时跳过 judge LLM 的相似度阈值。
const CONSENSUS_THRESHOLD = 0.9

/**
 * 归一化输出用于一致性比较：去首尾空白、小写、压多空白、去标点末尾差异。
 */
function normalizeForConsensus(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

/**
 * 把字符串拆成 token 集合（按空白分词）。
 */
function tokenize(s) {
  return new Set(normalizeForConsensus(s).split(' ').filter(Boolean))
}

/**
 * 两两 Jaccard 相似度的最小值（最保守的一致性度量）。
 * 返回所有 worker 两两之间 Jaccard 的最小值——只要有一对差异大，整体就不算 consensus。
 * @param {string[]} outputs 归一化后的输出数组
 * @returns {number} 0..1
 */
function pairwiseAgreement(outputs) {
  if (outputs.length < 2) return 1
  const tokenSets = outputs.map(tokenize)
  // 先检查精确相等（最便宜）
  const allExact = outputs.every(o => o === outputs[0])
  if (allExact) return 1
  let minSim = 1
  for (let i = 0; i < tokenSets.length; i++) {
    for (let j = i + 1; j < tokenSets.length; j++) {
      const a = tokenSets[i]
      const b = tokenSets[j]
      let inter = 0
      for (const t of a) if (b.has(t)) inter++
      const union = a.size + b.size - inter
      const sim = union > 0 ? inter / union : 1
      if (sim < minSim) minSim = sim
    }
  }
  return minSim
}

/**
 * 裁判聚合的标准化输出。
 * @typedef {Object} ArbitrationResult
 * @property {'aggregated'|'degraded'|'single'|'no-inputs'} mode
 * @property {string} decision           裁判结论（一句话）
 * @property {number} confidence         0..1
 * @property {string} synthesis          综合分析（多段）
 * @property {Array<{actorId:string, agent:string, note:string}>} contributions 每个有效 worker 的贡献
 * @property {string|null} dissent       分歧/少数意见（无则 null）
 * @property {Array<{actorId:string, agent:string, status:string, error?:string}>} inputs 原始输入摘要
 * @property {boolean} ok
 * @property {string|null} error
 * @property {string|null} judgeModel    实际使用的裁判模型（降级时为 null）
 */

const ARBITRATOR_SYSTEM = [
  'You are an arbitrator model. Multiple worker sub-agents answered the same task in parallel.',
  'Your job is to synthesize their outputs into ONE authoritative, standardized result.',
  'You MUST return a single JSON object (no markdown, no prose) with this exact shape:',
  '{',
  '  "decision": "<one-sentence authoritative conclusion>",',
  '  "confidence": <number 0..1 reflecting agreement and evidence>,',
  '  "synthesis": "<2-6 sentences integrating the strongest points across workers>",',
  '  "contributions": [ { "actorId": "<id>", "note": "<what this worker added>" } ],',
  '  "dissent": "<minority view or unresolved conflict, or null if none>"',
  '}',
  'Rules: prefer the majority-supported conclusion; cite actorIds in contributions;',
  'if workers clearly agree, confidence should be high (>=0.8); if they conflict, lower it and record dissent;',
  'never invent actorIds not present in the inputs; never invent facts not supported by worker outputs.',
].join('\n')

function summarizeInputs(results) {
  return results.map(r => ({
    actorId: r.actorId || 'unknown',
    agent: r.agent || 'general-purpose',
    status: r.status || 'unknown',
    output: typeof r.output === 'string' ? r.output : '',
    error: r.error || null,
    toolCalls: Number.isFinite(r.toolCalls) ? r.toolCalls : 0,
  }))
}

function buildPrompt(task, inputs) {
  const taskLine = task ? `Task: ${task}` : 'Task: (not specified)'
  const workerBlocks = inputs.map((inp, i) => {
    const head = `### Worker ${i + 1} (actorId=${inp.actorId}, agent=${inp.agent}, status=${inp.status}, toolCalls=${inp.toolCalls})`
    const body = inp.error
      ? `(failed: ${inp.error})`
      : (inp.output || '(no output)')
    return `${head}\n${body}`
  }).join('\n\n')
  return `${taskLine}\n\nWorker outputs:\n\n${workerBlocks}\n\nReturn the JSON object now.`
}

// 降级路径：LLM 不可用时，用启发式把 worker 输出聚合成结构化结果。
// 选 toolCalls 最多（探索更充分）且非空的 output 为主结论，标注 degraded。
function heuristicAggregate(task, inputs) {
  const usable = inputs.filter(i => i.output && i.output.trim())
  if (usable.length === 0) {
    return {
      mode: 'no-inputs',
      decision: 'All workers failed to produce output.',
      confidence: 0,
      synthesis: 'No usable worker output to aggregate.',
      contributions: [],
      dissent: null,
      inputs: inputs.map(({ output, ...rest }) => rest),
      ok: false,
      error: 'no usable worker outputs',
      judgeModel: null,
    }
  }
  // 主结论：取 toolCalls 最多 + output 最长的 worker
  const ranked = usable.slice().sort((a, b) => {
    if (b.toolCalls !== a.toolCalls) return b.toolCalls - a.toolCalls
    return b.output.length - a.output.length
  })
  const primary = ranked[0]
  const others = ranked.slice(1)
  const agreement = others.filter(o => o.output.trim() === primary.output.trim()).length
  const confidence = others.length === 0 ? 0.6 : Math.min(0.9, 0.5 + (agreement / others.length) * 0.4)

  return {
    mode: 'degraded',
    decision: primary.output.slice(0, 160).replace(/\s+/g, ' '),
    confidence: Number(confidence.toFixed(2)),
    synthesis: `Heuristic aggregation (judge LLM unavailable). Primary worker ${primary.actorId} explored most (${primary.toolCalls} tool calls). ` +
      (others.length ? `${others.length} other worker(s) also produced output.` : 'No other workers produced output.'),
    contributions: ranked.map(r => ({ actorId: r.actorId, agent: r.agent, note: r.output.slice(0, 100).replace(/\s+/g, ' ') })),
    dissent: others.length && agreement === 0 ? 'Workers produced divergent outputs; no agreement.' : null,
    inputs: inputs.map(({ output, ...rest }) => rest),
    ok: true,
    error: null,
    judgeModel: null,
  }
}

export class Arbitrator {
  /**
   * @param {object} options
   * @param {object} [options.llm]          injected LLM client (must expose generateJson)
   * @param {object} [options.providerKey]
   * @param {string} [options.model]
   * @param {object} [options.eventBus]
   * @param {AbortSignal} [options.signal]
   */
  constructor(options = {}) {
    this.llm = options.llm || createLLMClient({
      providerKey: options.providerKey,
      model: options.model,
    })
    this.eventBus = options.eventBus || getEventBus()
    this.signal = options.signal || null
  }

  /**
   * 聚合多个 worker 的结果。
   * @param {Array<{actorId, agent, status, output, error?, toolCalls?}>} results
   * @param {object} [ctx]
   * @param {string} [ctx.task]   原始任务描述（提升裁判质量）
   * @returns {Promise<ArbitrationResult>}
   */
  async arbitrate(results, ctx = {}) {
    const inputs = summarizeInputs(results || [])
    const task = ctx.task || ''

    // 单一成功 worker：直接回显，省一次裁判调用
    const usable = inputs.filter(i => i.output && i.output.trim())
    if (usable.length === 1 && inputs.every(i => i.status === 'completed' || i.output)) {
      const only = usable[0]
      const single = {
        mode: 'single',
        decision: only.output.slice(0, 160).replace(/\s+/g, ' '),
        confidence: 0.85,
        synthesis: `Single worker ${only.actorId} completed the task. Output echoed as authoritative.`,
        contributions: [{ actorId: only.actorId, agent: only.agent, note: 'sole worker' }],
        dissent: null,
        inputs: inputs.map(({ output, ...rest }) => rest),
        ok: true,
        error: null,
        judgeModel: this.llm?.model || null,
      }
      this._publish('arbitrator:single', single)
      return single
    }

    // B2 智能门控：全员输出归一化后高度一致（consensus）时，直接采信，
    // 不调 judge LLM，省一次（最贵的）调用。归一化：去空白、小写、压多空格。
    // 用 token Jaccard 相似度衡量一致度；阈值 0.9 视为 consensus。
    if (usable.length >= 2) {
      const normalized = usable.map(u => normalizeForConsensus(u.output))
      const agreement = pairwiseAgreement(normalized)
      if (agreement >= CONSENSUS_THRESHOLD) {
        const primary = usable[0]
        const consensus = {
          mode: 'consensus',
          decision: primary.output.slice(0, 160).replace(/\s+/g, ' '),
          confidence: Number(Math.min(0.98, 0.8 + agreement * 0.18).toFixed(2)),
          synthesis: `All ${usable.length} workers reached consensus (similarity=${agreement.toFixed(2)}). ` +
            `Primary worker ${primary.actorId} output adopted without judge LLM call (cost saved).`,
          contributions: usable.map(u => ({ actorId: u.actorId, agent: u.agent, note: u.output.slice(0, 100).replace(/\s+/g, ' ') })),
          dissent: null,
          inputs: inputs.map(({ output, ...rest }) => rest),
          ok: true,
          error: null,
          judgeModel: null,
        }
        this._publish('arbitrator:consensus', consensus)
        return consensus
      }
    }

    // 无可用输入：直接降级返回 no-inputs
    if (usable.length === 0) {
      const degraded = heuristicAggregate(task, inputs)
      this._publish('arbitrator:degraded', degraded)
      return degraded
    }

    // 正式裁判路径：调用 LLM 聚合
    this._publish('arbitrator:start', { task, workerCount: inputs.length })
    let judged = null
    try {
      judged = await this.llm.generateJson(buildPrompt(task, inputs), {
        system: ARBITRATOR_SYSTEM,
        maxTokens: 1024,
        signal: this.signal || undefined,
      })
    } catch (err) {
      const degraded = heuristicAggregate(task, inputs)
      degraded.error = `judge LLM threw: ${err?.message || err}`
      this._publish('arbitrator:degraded', degraded)
      return degraded
    }

    if (!judged || typeof judged !== 'object' || typeof judged.decision !== 'string') {
      const degraded = heuristicAggregate(task, inputs)
      degraded.error = 'judge LLM returned no usable JSON'
      this._publish('arbitrator:degraded', degraded)
      return degraded
    }

    const confidence = Number.isFinite(judged.confidence)
      ? Math.max(0, Math.min(1, judged.confidence))
      : 0.7

    const result = {
      mode: 'aggregated',
      decision: String(judged.decision).slice(0, 500),
      confidence,
      synthesis: judged.synthesis ? String(judged.synthesis).slice(0, 2000) : judged.decision,
      contributions: Array.isArray(judged.contributions)
        ? judged.contributions
            .filter(c => c && c.actorId)
            .map(c => ({ actorId: String(c.actorId), agent: String(c.agent || 'worker'), note: String(c.note || '').slice(0, 300) }))
        : [],
      dissent: judged.dissent ? String(judged.dissent).slice(0, 500) : null,
      inputs: inputs.map(({ output, ...rest }) => rest),
      ok: true,
      error: null,
      judgeModel: this.llm?.model || null,
    }
    this._publish('arbitrator:complete', result)
    return result
  }

  _publish(event, payload) {
    try {
      this.eventBus?.publish?.(event, payload)
    } catch {}
  }
}

/**
 * 把裁判结果渲染成一段给父代理看的文本（注入回主对话）。
 */
export function renderArbitration(result) {
  if (!result || !result.ok) {
    return `[arbitration ${result?.mode || 'failed'}] ${result?.error || 'no result'}`
  }
  const lines = [
    `[arbitration ${result.mode} confidence=${result.confidence} judge=${result.judgeModel || 'heuristic'}]`,
    `Decision: ${result.decision}`,
  ]
  if (result.synthesis) lines.push(`Synthesis: ${result.synthesis}`)
  if (result.contributions?.length) {
    lines.push('Contributions:')
    for (const c of result.contributions) lines.push(`  - ${c.actorId} (${c.agent}): ${c.note}`)
  }
  if (result.dissent) lines.push(`Dissent: ${result.dissent}`)
  return lines.join('\n')
}
