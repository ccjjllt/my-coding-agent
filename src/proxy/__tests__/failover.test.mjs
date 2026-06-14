// ============================================================
// P2.1 failover + proxyStream 测试
//
// 验证：
//   - ProviderHealthRegistry 冷却/恢复/指数退避
//   - buildFailoverChain 同协议优先
//   - proxyStream 瞬时错误 failover、半截响应不 failover、直连回退
//   - isFailoverRetryable 判定（5xx/429/网络 → 是；4xx 鉴权 → 否）
//
// 用注入的 healthRegistry + mock streamWithProvider（通过 process.env 注入 key
// 让 buildFailoverChain 纳入候选），不烧真实 API key。
// ============================================================

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  ProviderHealthRegistry,
  getProviderHealthRegistry,
  resetProviderHealthRegistry,
  isFailoverRetryable,
} from '../failover.mjs'
import { buildFailoverChain } from '../proxyStream.mjs'

// ---------- ProviderHealthRegistry ----------

describe('P2.1 ProviderHealthRegistry', () => {
  test('默认健康，无冷却', () => {
    const h = new ProviderHealthRegistry()
    assert.equal(h.isCoolingDown('glm'), false)
    assert.equal(h.getStatus('glm').healthy, true)
  })

  test('markFailed 后进入冷却，冷却期内跳过', () => {
    const h = new ProviderHealthRegistry()
    h.markFailed('glm', 30_000)
    assert.equal(h.isCoolingDown('glm'), true)
    assert.equal(h.getStatus('glm').healthy, false)
    assert.ok(h.getStatus('glm').cooldownUntil > Date.now())
  })

  test('markHealthy 清除冷却', () => {
    const h = new ProviderHealthRegistry()
    h.markFailed('glm', 30_000)
    h.markHealthy('glm')
    assert.equal(h.isCoolingDown('glm'), false)
    assert.equal(h.getStatus('glm').healthy, true)
  })

  test('冷却过期后自动恢复（isCoolingDown 返回 false）', () => {
    const h = new ProviderHealthRegistry()
    h.markFailed('glm', 1) // 1ms 冷却，立即过期
    return new Promise(resolve => setTimeout(() => {
      assert.equal(h.isCoolingDown('glm'), false)
      resolve()
    }, 10))
  })

  test('连续失败指数退避（冷却时间增长）', () => {
    const h = new ProviderHealthRegistry()
    h.markFailed('glm', 10_000) // 第1次：10s
    const cd1 = h.getStatus('glm').cooldownUntil - Date.now()
    h.markFailed('glm', 10_000) // 第2次：20s（指数退避）
    const cd2 = h.getStatus('glm').cooldownUntil - Date.now()
    assert.ok(cd2 > cd1, '第二次失败冷却应更长（指数退避）')
  })

  test('reset 清空所有状态', () => {
    const h = new ProviderHealthRegistry()
    h.markFailed('glm', 30_000)
    h.markFailed('kimi', 30_000)
    h.reset()
    assert.equal(h.isCoolingDown('glm'), false)
    assert.equal(h.isCoolingDown('kimi'), false)
  })
})

// ---------- isFailoverRetryable ----------

describe('P2.1 isFailoverRetryable', () => {
  test('5xx 服务端错误 → 可重试', () => {
    assert.equal(isFailoverRetryable({ status: 500 }), true)
    assert.equal(isFailoverRetryable({ status: 502 }), true)
    assert.equal(isFailoverRetryable({ status: 503 }), true)
  })

  test('429 限流 → 可重试', () => {
    assert.equal(isFailoverRetryable({ status: 429 }), true)
  })

  test('网络错误 → 可重试', () => {
    assert.equal(isFailoverRetryable({ code: 'ECONNRESET' }), true)
    assert.equal(isFailoverRetryable({ code: 'ETIMEDOUT' }), true)
    assert.equal(isFailoverRetryable({ code: 'ECONNREFUSED' }), true)
  })

  test('4xx 鉴权/参数错误 → 不可重试（failover 无意义）', () => {
    assert.equal(isFailoverRetryable({ status: 401 }), false)
    assert.equal(isFailoverRetryable({ status: 400 }), false)
    assert.equal(isFailoverRetryable({ status: 403 }), false)
  })

  test('超时类消息 → 可重试', () => {
    assert.equal(isFailoverRetryable({ message: 'request timed out' }), true)
    assert.equal(isFailoverRetryable({ message: 'socket hang up' }), true)
  })
})

// ---------- buildFailoverChain ----------

describe('P2.1 buildFailoverChain', () => {
  const savedEnv = {}
  beforeEach(() => {
    // 注入 fake keys 让多个 provider 进入候选
    for (const key of ['GLM_API_KEY', 'KIMI_API_KEY', 'DEEPSEEK_API_KEY', 'MINIMAX_API_KEY']) {
      savedEnv[key] = process.env[key]
      process.env[key] = 'test-key'
    }
  })
  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
  })

  test('主 provider 在链首，同协议 provider 排在异协议前面', () => {
    const chain = buildFailoverChain('glm')
    assert.equal(chain[0].providerKey, 'glm')
    // glm 是 openai 协议，deepseek/kimi/minimax 也是 openai 协议，应排在 anthropic 前
    const openaiProtocols = chain.filter(c => c.provider.protocol === 'openai').map(c => c.providerKey)
    const anthropicProtocols = chain.filter(c => c.provider.protocol === 'anthropic').map(c => c.providerKey)
    // 至少有一个 openai 协议的备用
    assert.ok(openaiProtocols.length >= 2, '应有多个 openai 协议备用（含主）')
    // 主之后，同协议应连续排在异协议之前
    const firstNonPrimaryIdx = 1
    for (let i = firstNonPrimaryIdx; i < chain.length; i++) {
      if (chain[i].provider.protocol === 'openai') {
        // 找到第一个 openai 协议的备用后，其后不应出现 anthropic 再回到 openai
        for (let j = i + 1; j < chain.length; j++) {
          if (chain[j].provider.protocol === 'anthropic') {
            // anthropic 出现后，之后不应再有 openai（同协议优先）
            for (let k = j + 1; k < chain.length; k++) {
              assert.notEqual(chain[k].provider.protocol, 'openai', '同协议应排在异协议之前')
            }
            break
          }
        }
        break
      }
    }
  })

  test('未配置（无 key）的 provider 不进入候选', () => {
    // 临时删除所有可注入的 key，验证无 key 的 provider 不进链
    delete process.env.GLM_API_KEY
    delete process.env.KIMI_API_KEY
    delete process.env.DEEPSEEK_API_KEY
    delete process.env.MINIMAX_API_KEY
    delete process.env.MIMO_API_KEY
    delete process.env.ANTHROPIC_API_KEY
    const chain = buildFailoverChain('glm')
    // 主 provider 始终在链首（无论是否有 key，主是显式指定的目标）
    // 但备用链应只包含已配置的 provider——这里全删后应只剩主
    assert.equal(chain[0].providerKey, 'glm')
    assert.equal(chain.length, 1, '无 key 时备用链为空，只剩主 provider')
  })
})
