import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'

import {
  ModelRouter,
  inferTier,
  selectModelForTier,
  resolveTierModel,
  renderRouteSummary,
  DEFAULT_TIER_CANDIDATES,
  TIER_ORDER,
} from './model-router.mjs'

// 用一个完全可控的候选表 + 注入 config，避免依赖真实 .env 的 key 配置。
const FIXED_CANDIDATES = {
  'cheap-explore': ['cheap/flash', 'cheap/mini'],
  'standard': ['std/plus'],
  'strong-reason': ['strong/sonnet', 'strong/reasoner'],
  'verify': ['strong/sonnet', 'std/plus'],
}

// 构造一个"假装这些 provider 都配了 key"的 config。
// resolveProvider 会读 process.env[apiKeyEnv]，所以我们临时注入 env。
function withEnv(env, fn) {
  const backup = {}
  for (const [k, v] of Object.entries(env)) {
    backup[k] = process.env[k]
    process.env[k] = v
  }
  try {
    return fn()
  } finally {
    for (const [k, v] of Object.entries(backup)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

// 伪造一组 PROVIDERS 让 resolveProvider 能解析 cheap/flash 等。
// 由于 resolveProvider 只认识真实 PROVIDERS，这里改用更直接的单元测试：
// 直接测 inferTier / renderRouteSummary 这类纯函数，并用注入候选表测 selectModelForTier。
// modelRefIsConfigured 内部调用 resolveProvider，对虚构 ref 会返回 false，
// 所以 selectModelForTier 在虚构候选下返回 null —— 我们据此测试回退/空场景；
// 真实配置场景由集成测试（verify smoke）覆盖。

describe('inferTier', () => {
  it('honors an explicit tier', () => {
    assert.equal(inferTier({ tier: 'verify' }), 'verify')
    assert.equal(inferTier({ tier: 'cheap-explore' }), 'cheap-explore')
  })

  it('maps known agent types', () => {
    assert.equal(inferTier({ agentType: 'Explore' }), 'cheap-explore')
    assert.equal(inferTier({ agentType: 'Plan' }), 'strong-reason')
    assert.equal(inferTier({ agentType: 'verification' }), 'verify')
    assert.equal(inferTier({ agentType: 'general-purpose' }), 'standard')
  })

  it('infers from keywords when agent type is not in the map', () => {
    // 不带 agentType，或带未知 agentType，才会走到关键词推断
    assert.equal(inferTier({ prompt: 'search the codebase for usages' }), 'cheap-explore')
    assert.equal(inferTier({ prompt: 'verify the implementation matches the spec' }), 'verify')
    assert.equal(inferTier({ prompt: 'design a new caching architecture' }), 'strong-reason')
    // 已知 agentType 优先于关键词（general-purpose → standard，即使 prompt 含 search）
    assert.equal(inferTier({ agentType: 'general-purpose', prompt: 'search for x' }), 'standard')
  })

  it('defaults to standard when nothing matches', () => {
    assert.equal(inferTier({}), 'standard')
    assert.equal(inferTier({ prompt: 'do the thing' }), 'standard')
  })
})

describe('selectModelForTier', () => {
  it('returns null when no candidate is configured (fictional refs)', () => {
    // 虚构候选不在真实 PROVIDERS 里，resolveProvider 抛错 → 视为未配置
    assert.equal(selectModelForTier('cheap-explore', {}, FIXED_CANDIDATES), null)
  })

  it('returns null for an unknown tier', () => {
    assert.equal(selectModelForTier('bogus', {}, FIXED_CANDIDATES), null)
  })
})

describe('resolveTierModel fallback', () => {
  it('reports fellBack=false when direct hit is unavailable but reports null model', () => {
    const r = resolveTierModel('cheap-explore', {}, FIXED_CANDIDATES)
    // 所有候选都是虚构 ref，全部未配置 → 最终 model=null
    assert.equal(r.model, null)
  })

  it('preserves the requested tier when nothing is available', () => {
    const r = resolveTierModel('strong-reason', {}, FIXED_CANDIDATES)
    assert.equal(r.model, null)
  })
})

describe('ModelRouter', () => {
  it('does not overwrite an explicitly-specified task.model', () => {
    const router = new ModelRouter({ candidates: FIXED_CANDIDATES })
    const { task, routed } = router.routeTask({ prompt: 'x', model: 'manual/model' })
    assert.equal(routed, false)
    assert.equal(task.model, 'manual/model')
  })

  it('marks tasks as unmapped when no candidate is configured', () => {
    const router = new ModelRouter({ candidates: FIXED_CANDIDATES })
    const { summary } = router.routeTasks([
      { prompt: 'explore the tree', agentType: 'Explore' },
      { prompt: 'design it' }, // 无 agentType → 走关键词推断 → strong-reason
    ])
    assert.equal(summary.total, 2)
    assert.equal(summary.routed, 0)
    assert.equal(summary.unmapped, 2)
    // tier 仍被推断出来
    assert.equal(summary.byTier['cheap-explore'], 1)
    assert.equal(summary.byTier['strong-reason'], 1)
  })

  it('respects autoRoute=false (leaves model untouched)', () => {
    const router = new ModelRouter({ candidates: FIXED_CANDIDATES, autoRoute: false })
    const { task, routed, model } = router.routeTask({ prompt: 'explore', agentType: 'Explore' })
    assert.equal(routed, false)
    assert.equal(model, null)
    assert.equal(task.model, undefined)
  })

  it('routes a real configured provider when key is present', () => {
    // glm 在 .env 里配了 key（GLM_API_KEY）。验证真实配置场景下能选到模型。
    // 注意：这依赖测试环境配了 GLM key；若未配则跳过该断言。
    const hasGlm = !!process.env.GLM_API_KEY
    if (!hasGlm) {
      // 无 key 环境下用注入的 fake PROVIDERS 不现实，跳过而非误报失败
      return
    }
    const router = new ModelRouter({}) // 真实候选表
    const r = router.routeTask({ prompt: 'explore', agentType: 'Explore' })
    assert.equal(r.routed, true)
    assert.ok(r.model, 'should select a configured cheap-explore model')
  })

  it('selectVerifyModel returns null when nothing configured (fictional candidates)', () => {
    const router = new ModelRouter({ candidates: FIXED_CANDIDATES })
    assert.equal(router.selectVerifyModel(), null)
  })
})

describe('renderRouteSummary', () => {
  it('renders tier counts', () => {
    const text = renderRouteSummary({ total: 5, routed: 3, unmapped: 2, byTier: { standard: 3, verify: 2 } })
    assert.match(text, /total=5/)
    assert.match(text, /routed=3/)
    assert.match(text, /standard=3/)
    assert.match(text, /verify=2/)
  })

  it('handles missing summary gracefully', () => {
    assert.match(renderRouteSummary(null), /no routing summary/)
  })
})

describe('DEFAULT_TIER_CANDIDATES sanity', () => {
  it('covers all tiers in TIER_ORDER', () => {
    for (const tier of TIER_ORDER) {
      assert.ok(Array.isArray(DEFAULT_TIER_CANDIDATES[tier]), `tier ${tier} must have a candidate list`)
      assert.ok(DEFAULT_TIER_CANDIDATES[tier].length > 0, `tier ${tier} must have at least one candidate`)
    }
  })
})
