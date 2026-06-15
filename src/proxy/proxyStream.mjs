// ============================================================
// 协议翻译代理 — 引擎级 failover 路由（P2.1）
//
// 对标 cc-haha 的 src/server/proxy/handler.ts 思路：让 agent loop 对 provider
// 容灾无感。engine 始终通过 proxyStream 发请求，proxyStream 负责：
//   1. 选择一个健康的 provider（主 + 备用链，冷却期内跳过）
//   2. 委托 streamWithProvider（它按 protocol 分发到 anthropic/openai 流）
//   3. 若在"首个字节前"出现瞬时错误，标记 provider 冷却并 failover 到下一个
//   4. 一旦开始产出（text_delta/tool_use_start），不再 failover（避免半截响应）
//
// 这层是纯编排：协议翻译由 providers.mjs 的 streamAnthropicProtocol /
// streamOpenAIProtocol 负责（它们已把 Anthropic content blocks 统一成事件流）。
// proxyStream 只增加"健康选择 + failover"能力。
// ============================================================

import { streamWithProvider, PROVIDERS, resolveProvider } from '../services/providers.mjs'
import { getProviderHealthRegistry, isFailoverRetryable } from './failover.mjs'

/**
 * 为一个目标 provider 构建备用链。
 * 策略：主 provider + 其它已配置（有 API key）的 provider，按协议兼容性排序。
 * 例如主 provider 是 openai 协议（deepseek/glm/kimi/minimax），备用优先选同协议的。
 *
 * @param {string} primaryKey - 主 provider key
 * @returns {Array<{providerKey: string, provider: object, model: string}>}
 */
export function buildFailoverChain(primaryKey, { config = {}, provider = null, model = null } = {}) {
  const chain = []
  const seen = new Set()
  const primary = provider || PROVIDERS[primaryKey]
  if (primary) {
    chain.push({ providerKey: primaryKey, provider: primary, model: model || primary.defaultModel })
    seen.add(primaryKey)
  }

  // 同协议优先：把与主 provider 同协议的已配置 provider 排前面
  const primaryProtocol = primary?.protocol
  const sameProtocol = []
  const otherProtocol = []
  for (const [key, p] of Object.entries(PROVIDERS)) {
    if (seen.has(key)) continue
    // 只纳入"已配置"（有 API key 或显式 options.apiKey）的 provider
    const hasKey = process.env[p.apiKeyEnv] || p.options?.apiKey
    if (!hasKey) continue
    if (p.protocol === primaryProtocol) sameProtocol.push({ providerKey: key, provider: p, model: p.defaultModel })
    else otherProtocol.push({ providerKey: key, provider: p, model: p.defaultModel })
  }
  chain.push(...sameProtocol, ...otherProtocol)
  return chain
}

/**
 * 带 failover 的流式查询。
 *
 * @param {object} params
 * @param {string} params.providerKey - 主 provider key
 * @param {string} params.model - 请求的模型（主 provider 用；备用链用各自 defaultModel）
 * @param {Array} params.messages - Anthropic 协议消息
 * @param {string} params.systemPrompt
 * @param {Array} params.tools
 * @param {number} [params.maxTokens]
 * @param {object} [params.provider] - 主 provider 配置（可选，缺省从 PROVIDERS 取）
 * @param {AbortSignal} [params.signal]
 * @param {object} [params.healthRegistry] - 注入健康注册表（测试用）
 * @param {boolean} [params.failover=true] - 是否启用 failover（CHOVY_PROXY=0 关闭走直连）
 * @yields 透传 streamWithProvider 的事件；failover 时额外发 proxy:failover 事件
 */
export async function* proxyStream({
  providerKey,
  model,
  messages,
  systemPrompt,
  tools,
  maxTokens = 8192,
  provider,
  signal,
  healthRegistry,
  failover = true,
}) {
  const health = healthRegistry || getProviderHealthRegistry()

  // failover 关闭 → 直接透传（向后兼容 CHOVY_PROXY=0 直连路径）
  if (!failover) {
    yield* streamWithProvider({ providerKey, model, messages, systemPrompt, tools, maxTokens, provider, signal })
    return
  }

  const chain = buildFailoverChain(providerKey, { provider, model })
  let lastError = null

  for (let i = 0; i < chain.length; i++) {
    const candidate = chain[i]

    // 冷却期内跳过
    if (health.isCoolingDown(candidate.providerKey)) {
      continue
    }

    // 用候选 provider 的 model（主 provider 用请求的 model，备用用各自 defaultModel）
    const useModel = i === 0 ? model : candidate.model
    const useProvider = i === 0 ? (provider || candidate.provider) : candidate.provider

    let streamedAny = false
    try {
      for await (const event of streamWithProvider({
        providerKey: candidate.providerKey,
        model: useModel,
        messages,
        systemPrompt,
        tools,
        maxTokens,
        provider: useProvider,
        signal,
      })) {
        // 第一个实质事件（非 meta）出现 = 已开始流式输出，此后不再 failover。
        // D5：thinking_start/thinking_delta 也算实质输出（推理模型常先吐思考块），
        // 否则在只产出 thinking 的早期阶段仍会触发不必要的 failover。
        if (!streamedAny && (event.type === 'text_delta' || event.type === 'tool_use_start' || event.type === 'text_start' || event.type === 'thinking_start' || event.type === 'thinking_delta')) {
          streamedAny = true
        }
        yield event
      }
      // 成功完成：标记健康
      health.markHealthy(candidate.providerKey)
      return
    } catch (err) {
      lastError = err
      // 已 abort → 不 failover，直接抛
      if (signal?.aborted || err?.name === 'AbortError') throw err

      // 已开始流式输出 → 不能 failover（会破坏半截响应），抛错
      if (streamedAny) throw err

      // 未开始且非瞬时错误（4xx 鉴权/参数）→ failover 无意义，抛错
      if (!isFailoverRetryable(err)) throw err

      // 瞬时错误 + 未开始 → 标记冷却，尝试下一个 provider
      health.markFailed(candidate.providerKey)
      yield {
        type: 'proxy:failover',
        data: {
          fromProvider: candidate.providerKey,
          reason: err?.message || String(err),
          remaining: chain.length - i - 1,
        },
      }
      continue
    }
  }

  // 链上所有 provider 都失败
  throw lastError || new Error(`All providers in failover chain exhausted for ${providerKey}`)
}
