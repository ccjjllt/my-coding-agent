import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { Arbitrator, renderArbitration } from '../Arbitrator.mjs'

// 一个静默的 eventBus，只记录事件，避免测试输出噪音
function silentBus() {
  const events = []
  return { events, publish: (e, p) => events.push({ event: e, payload: p }) }
}

function makeLlm(json) {
  return {
    model: 'mock-judge',
    generateJson: async () => json,
    generate: async () => ({ ok: true, text: JSON.stringify(json) }),
  }
}

function throwingLlm(err = new Error('boom')) {
  return { model: 'mock-judge', generateJson: async () => { throw err } }
}

describe('Arbitrator', () => {
  it('aggregates multiple worker outputs into a standardized result', async () => {
    const bus = silentBus()
    const arb = new Arbitrator({
      llm: makeLlm({
        decision: 'Use the strategy API',
        confidence: 0.9,
        synthesis: 'All three workers converged on the strategy API approach.',
        contributions: [
          { actorId: 'a1', agent: 'general-purpose', note: 'found strategy API' },
          { actorId: 'a2', agent: 'Explore', note: 'confirmed docs' },
        ],
        dissent: null,
      }),
      eventBus: bus,
    })

    const results = [
      { actorId: 'a1', agent: 'general-purpose', status: 'completed', output: 'Use strategy API', toolCalls: 5 },
      { actorId: 'a2', agent: 'Explore', status: 'completed', output: 'docs confirm strategy API', toolCalls: 3 },
      { actorId: 'a3', agent: 'general-purpose', status: 'completed', output: 'strategy API is correct', toolCalls: 4 },
    ]

    const out = await arb.arbitrate(results, { task: 'decide the API approach' })

    assert.equal(out.mode, 'aggregated')
    assert.equal(out.ok, true)
    assert.equal(out.decision, 'Use the strategy API')
    assert.equal(out.confidence, 0.9)
    assert.ok(Array.isArray(out.contributions))
    assert.equal(out.contributions.length, 2)
    assert.equal(out.judgeModel, 'mock-judge')
    assert.equal(out.dissent, null)
    // inputs 不应携带完整 output（避免体积膨胀）
    assert.equal(out.inputs.some(i => 'output' in i), false)
    assert.ok(bus.events.some(e => e.event === 'arbitrator:complete'))
    assert.ok(bus.events.some(e => e.event === 'arbitrator:start'))
  })

  it('clamps confidence into [0,1]', async () => {
    const arb = new Arbitrator({ llm: makeLlm({ decision: 'x', confidence: 5, synthesis: 's' }) })
    const out = await arb.arbitrate([
      { actorId: 'a', agent: 'g', status: 'completed', output: 'x', toolCalls: 1 },
      { actorId: 'b', agent: 'g', status: 'completed', output: 'y', toolCalls: 1 },
    ])
    assert.equal(out.confidence, 1)
  })

  it('echos a single completed worker as authoritative (saves a judge call)', async () => {
    const bus = silentBus()
    let called = 0
    const arb = new Arbitrator({
      llm: { model: 'mock', generateJson: async () => { called++; return null } },
      eventBus: bus,
    })
    const out = await arb.arbitrate([
      { actorId: 'solo', agent: 'general-purpose', status: 'completed', output: 'did the thing', toolCalls: 2 },
    ])
    assert.equal(out.mode, 'single')
    assert.equal(called, 0, 'judge LLM must not be called for a single worker')
    assert.equal(out.decision.slice(0, 4), 'did ')
    assert.ok(bus.events.some(e => e.event === 'arbitrator:single'))
  })

  it('degrades gracefully when all workers failed (no usable output)', async () => {
    const bus = silentBus()
    const arb = new Arbitrator({ llm: makeLlm({ decision: 'x' }), eventBus: bus })
    const out = await arb.arbitrate([
      { actorId: 'a', agent: 'g', status: 'failed', output: '', error: 'boom', toolCalls: 0 },
      { actorId: 'b', agent: 'g', status: 'failed', output: '', error: 'kaboom', toolCalls: 0 },
    ])
    assert.equal(out.mode, 'no-inputs')
    assert.equal(out.ok, false)
    assert.equal(out.confidence, 0)
    assert.ok(bus.events.some(e => e.event === 'arbitrator:degraded'))
  })

  it('degrades to heuristic aggregation when judge LLM throws', async () => {
    const arb = new Arbitrator({ llm: throwingLlm(new Error('network down')) })
    const out = await arb.arbitrate([
      { actorId: 'a', agent: 'g', status: 'completed', output: 'first answer', toolCalls: 2 },
      { actorId: 'b', agent: 'g', status: 'completed', output: 'second answer', toolCalls: 5 },
    ])
    assert.equal(out.mode, 'degraded')
    assert.equal(out.ok, true)
    assert.equal(out.judgeModel, null)
    // 启发式应选 toolCalls 最多的 worker（b）
    assert.match(out.decision, /second answer/)
    assert.match(out.error || '', /network down/)
  })

  it('degrades when judge LLM returns non-JSON / missing decision', async () => {
    const arb = new Arbitrator({ llm: makeLlm(null) })
    // B2 后：全员一致会触发 consensus 门控跳过 judge。为真正测试 judge 返回
    // 非 JSON 的降级路径，这里让两个 worker 输出分歧（低于 consensus 阈值）。
    const out = await arb.arbitrate([
      { actorId: 'a', agent: 'g', status: 'completed', output: 'first answer about auth', toolCalls: 1 },
      { actorId: 'b', agent: 'g', status: 'completed', output: 'second answer about caching', toolCalls: 1 },
    ])
    assert.equal(out.mode, 'degraded')
    assert.match(out.error || '', /no usable JSON/)
  })

  it('B2: reaches consensus and skips judge when workers agree', async () => {
    let called = 0
    const arb = new Arbitrator({
      llm: { model: 'm', generateJson: async () => { called++; return null } },
    })
    const out = await arb.arbitrate([
      { actorId: 'a', agent: 'g', status: 'completed', output: 'the answer is 42', toolCalls: 1 },
      { actorId: 'b', agent: 'g', status: 'completed', output: 'the answer is 42', toolCalls: 1 },
      { actorId: 'c', agent: 'g', status: 'completed', output: 'the answer is 42', toolCalls: 1 },
    ])
    assert.equal(out.mode, 'consensus')
    assert.equal(called, 0, 'judge LLM should not be called on consensus')
    assert.ok(out.confidence >= 0.9)
  })

  it('honors an aborted signal path via injected throwing llm', async () => {
    const arb = new Arbitrator({
      llm: { model: 'm', generateJson: async () => { throw new Error('aborted') } },
      signal: AbortSignal.abort(),
    })
    const out = await arb.arbitrate([
      { actorId: 'a', agent: 'g', status: 'completed', output: 'x', toolCalls: 1 },
      { actorId: 'b', agent: 'g', status: 'completed', output: 'y', toolCalls: 1 },
    ])
    assert.equal(out.mode, 'degraded')
    assert.equal(out.ok, true)
  })
})

describe('renderArbitration', () => {
  it('renders a successful aggregated result into readable text', () => {
    const text = renderArbitration({
      mode: 'aggregated',
      ok: true,
      confidence: 0.88,
      judgeModel: 'glm-4-plus',
      decision: 'Adopt strategy API',
      synthesis: 'Workers converged.',
      contributions: [{ actorId: 'a1', agent: 'g', note: 'docs' }],
      dissent: null,
      inputs: [],
      error: null,
    })
    assert.match(text, /\[arbitration aggregated/)
    assert.match(text, /Adopt strategy API/)
    assert.match(text, /a1/)
  })

  it('renders a failed result compactly', () => {
    const text = renderArbitration({ ok: false, mode: 'no-inputs', error: 'nothing to aggregate' })
    assert.match(text, /no-inputs/)
    assert.match(text, /nothing to aggregate/)
  })
})
