// ============================================================
// ModelRouter - 多模型智能调度策略
//
// 对标 Claude Code 的"多模型智能调度"：根据任务的类型/复杂度/成本，
// 把 worker 路由到不同档位的模型，实现"低成本组合超越单一前沿模型"。
//
// 设计：
// - 四档模型池：cheap-explore（探索）→ standard（通用）→ strong-reason（推理）→ verify（校验）
// - 每档有候选模型列表，按"已配置 key"过滤，取第一个可用的
// - 任务可显式指定 tier，或通过关键词/agentType 自动推断 tier
// - 失败降级：某档无可用模型时，向相邻档回退
// - 纯函数 + 可注入候选表，便于测试
// ============================================================

import { findConfiguredProvider, resolveProvider, PROVIDERS } from './providers.mjs'

/**
 * 任务档位。从便宜到昂贵，对应不同的任务复杂度。
 * @typedef {'cheap-explore'|'standard'|'strong-reason'|'verify'} ModelTier
 */

// 默认档位 → 候选模型引用（provider/model）。
// 顺序即优先级：第一个"已配置 key 且未被禁用"的候选被选中。
// 这些候选覆盖了项目支持的 provider 矩阵，确保总能找到可用档位。
export const DEFAULT_TIER_CANDIDATES = {
  // 探索/读取：用便宜、快速的模型，大量并发也不心疼成本
  'cheap-explore': [
    'glm/glm-4-flash',
    'kimi/moonshot-v1-8k',
    'minimax/MiniMax-M2.7-highspeed',
    'mimo/mimo-v2.5-flash',
    'deepseek/deepseek-chat',
  ],
  // 通用编码：性价比档
  'standard': [
    'minimax/MiniMax-M2.7',
    'glm/glm-4-plus',
    'kimi/moonshot-v1-128k',
    'deepseek/deepseek-coder',
    'mimo/mimo-v2.5-pro',
  ],
  // 强推理：复杂设计/调试/架构决策
  'strong-reason': [
    'anthropic/claude-sonnet-4-20250514',
    'deepseek/deepseek-reasoner',
    'glm/glm-4-long',
  ],
  // 校验/裁判：用于 Arbitrator 与最终校验
  'verify': [
    'anthropic/claude-sonnet-4-20250514',
    'glm/glm-4-plus',
    'minimax/MiniMax-M2.7',
  ],
}

export const TIER_ORDER = ['cheap-explore', 'standard', 'strong-reason', 'verify']

// agentType → 推荐 tier 的映射（覆盖内置 agent）
const AGENT_TYPE_TIER = {
  'Explore': 'cheap-explore',
  'general-purpose': 'standard',
  'Plan': 'strong-reason',
  'verification': 'verify',
}

// 关键词 → tier 的启发式推断（当 agentType 无法决定 tier 时）
const KEYWORD_TIER_RULES = [
  { tier: 'cheap-explore', keywords: ['explore', 'search', 'find', 'list', 'grep', 'glob', 'read', 'survey', 'scan'] },
  { tier: 'verify', keywords: ['verify', 'validate', 'review', 'check', 'test', 'audit', 'inspect'] },
  { tier: 'strong-reason', keywords: ['design', 'architect', 'refactor', 'debug', 'reason', 'analyze', 'decide', 'plan'] },
]

function modelRefIsConfigured(modelRef, config = {}) {
  if (typeof modelRef !== 'string' || !modelRef.includes('/')) return false
  const [providerKey, modelName] = modelRef.split('/')
  // 严格校验：provider 必须是真实注册的（PROVIDERS 或 config.provider），
  // 否则 resolveProvider 会宽松回退到任意已配置 provider，导致误判。
  const knownProvider = PROVIDERS[providerKey] || config?.provider?.[providerKey]
  if (!knownProvider) return false
  try {
    const resolved = resolveProvider(modelRef, config)
    if (!resolved) return false
    // 解析出的 providerKey 必须与 ref 声明等价。
    // mimo 与 mimo_anthropic 共享 MIMO_API_KEY，且裸 MiMo 模型名按设计路由到
    // mimo_anthropic（已验证的 Anthropic 兼容端点）。故 mimo/* 引用解析到
    // mimo_anthropic 视为等价命中（修 B4：否则 mimo/* 候选永不命中）。
    const EQUIV_PROVIDERS = new Set(['mimo', 'mimo_anthropic'])
    const sameProvider = resolved.providerKey === providerKey
      || (EQUIV_PROVIDERS.has(resolved.providerKey) && EQUIV_PROVIDERS.has(providerKey))
    if (!sameProvider) return false
    const apiKey = resolved?.provider?.options?.apiKey || process.env[resolved?.provider?.apiKeyEnv || '']
    return !!apiKey
  } catch {
    return false
  }
}

/**
 * 推断任务的档位。
 * @param {object} task
 * @param {string} [task.agentType]
 * @param {string} [task.prompt]
 * @param {string} [task.description]
 * @param {ModelTier} [task.tier]   显式指定，最高优先级
 * @returns {ModelTier}
 */
export function inferTier(task = {}) {
  if (task.tier && TIER_ORDER.includes(task.tier)) return task.tier
  if (task.agentType && AGENT_TYPE_TIER[task.agentType]) return AGENT_TYPE_TIER[task.agentType]
  const text = `${task.description || ''} ${task.prompt || ''}`.toLowerCase()
  for (const rule of KEYWORD_TIER_RULES) {
    if (rule.keywords.some(k => text.includes(k))) return rule.tier
  }
  return 'standard'
}

/**
 * 为给定档位选出第一个可用（已配置 key）的模型引用。
 * @param {ModelTier} tier
 * @param {object} [config]
 * @param {object} [candidates]   注入候选表（测试用）
 * @returns {string|null}         model ref 如 'glm/glm-4-flash'，无可用则 null
 */
export function selectModelForTier(tier, config = {}, candidates = DEFAULT_TIER_CANDIDATES) {
  const list = candidates[tier]
  if (!Array.isArray(list)) return null
  for (const ref of list) {
    if (modelRefIsConfigured(ref, config)) return ref
  }
  return null
}

/**
 * 为档位选模型，失败时向相邻档回退。
 * 回退方向：cheap-explore/standard 向上回退（更强），strong-reason/verify 向下回退（更便宜）。
 * @param {ModelTier} tier
 * @param {object} [config]
 * @param {object} [candidates]
 * @returns {{model: string|null, tier: ModelTier, fellBack: boolean}}
 */
export function resolveTierModel(tier, config = {}, candidates = DEFAULT_TIER_CANDIDATES) {
  const direct = selectModelForTier(tier, config, candidates)
  if (direct) return { model: direct, tier, fellBack: false }

  // 相邻档回退顺序
  const fallbackOrder = tier === 'strong-reason' || tier === 'verify'
    ? ['standard', 'cheap-explore'] // 强档向下回退
    : ['standard', 'strong-reason', 'verify'] // 便宜档向上回退

  for (const alt of fallbackOrder) {
    if (alt === tier) continue
    const m = selectModelForTier(alt, config, candidates)
    if (m) return { model: m, tier: alt, fellBack: true }
  }
  return { model: null, tier, fellBack: false }
}

/**
 * ModelRouter：把一批任务批量路由到合适的模型。
 * 给每个 task 填充 `model` 字段（若未显式指定），返回带路由信息的结果。
 */
export class ModelRouter {
  /**
   * @param {object} [options]
   * @param {object} [options.config]
   * @param {object} [options.candidates]  注入候选表（测试）
   * @param {boolean} [options.autoRoute]  默认 true；为 false 时不自动填充 model
   */
  constructor(options = {}) {
    this.config = options.config || {}
    this.candidates = options.candidates || DEFAULT_TIER_CANDIDATES
    this.autoRoute = options.autoRoute !== false
  }

  /**
   * 路由单个任务。
   * @returns {{task: object, tier: ModelTier, model: string|null, fellBack: boolean, routed: boolean}}
   */
  routeTask(task = {}) {
    // 已显式指定 model 的任务不覆盖（尊重调用方意图）
    if (task.model) {
      return { task, tier: inferTier(task), model: task.model, fellBack: false, routed: false }
    }
    if (!this.autoRoute) {
      return { task, tier: inferTier(task), model: null, fellBack: false, routed: false }
    }
    const tier = inferTier(task)
    const { model, tier: resolvedTier, fellBack } = resolveTierModel(tier, this.config, this.candidates)
    const routedTask = model ? { ...task, model, tier: resolvedTier } : task
    return { task: routedTask, tier: resolvedTier, model, fellBack, routed: !!model }
  }

  /**
   * 批量路由。返回路由后的任务数组 + 路由摘要。
   * @param {Array<object>} tasks
   * @returns {{tasks: Array<object>, summary: {total:number, routed:number, byTier: object, unmapped:number}}}
   */
  routeTasks(tasks = []) {
    const routed = []
    let routedCount = 0
    let unmapped = 0
    const byTier = {}
    for (const task of tasks) {
      const r = this.routeTask(task)
      routed.push(r.task)
      if (r.routed) routedCount++
      else if (!task.model) unmapped++
      byTier[r.tier] = (byTier[r.tier] || 0) + 1
    }
    return {
      tasks: routed,
      summary: { total: tasks.length, routed: routedCount, byTier, unmapped },
    }
  }

  /**
   * 为 Arbitrator/校验场景选一个 verify 档模型。
   * @returns {string|null}
   */
  selectVerifyModel() {
    return selectModelForTier('verify', this.config, this.candidates)
  }
}

/**
 * 渲染路由摘要（注入回父代理对话，让编排可观测）。
 */
export function renderRouteSummary(summary) {
  if (!summary) return '(no routing summary)'
  const tiers = Object.entries(summary.byTier || {})
    .map(([t, n]) => `${t}=${n}`)
    .join(', ')
  return `[model-routing total=${summary.total} routed=${summary.routed} unmapped=${summary.unmapped} tiers{${tiers}}]`
}
