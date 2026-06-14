// ============================================================
// LLM client adapter - small wrapper around providers.streamWithProvider
// Used by background tasks (recall, dream, distill, compose, swarm)
// that need to call the LLM independently from the main query loop.
// ============================================================

import { streamWithProvider, findConfiguredProvider, resolveProvider, PROVIDERS } from './providers.mjs'

const FALLBACK_PROVIDER_ORDER = ['mimo_anthropic', 'mimo', 'anthropic', 'deepseek', 'glm', 'kimi', 'minimax']
const STRUCTURED_UNSUPPORTED = Symbol('structured_unsupported')
const STRUCTURED_FAILED = Symbol('structured_failed')

function configuredSelections() {
  const keys = [
    ...FALLBACK_PROVIDER_ORDER,
    ...Object.keys(PROVIDERS).filter(key => !FALLBACK_PROVIDER_ORDER.includes(key)),
  ]
  const seen = new Set()
  const selections = []
  for (const key of keys) {
    const def = PROVIDERS[key]
    if (!def) continue
    const configured = def.options?.apiKey || process.env[def.apiKeyEnv || '']
    if (!configured) continue
    try {
      const selected = resolveProvider(key)
      const id = `${selected.providerKey}/${selected.model}`
      if (seen.has(id)) continue
      seen.add(id)
      selections.push(selected)
    } catch {}
  }
  return selections
}

function selectionId(selection) {
  return `${selection?.providerKey || 'unknown'}/${selection?.model || 'unknown'}`
}

function isAbortError(err, signal) {
  return signal?.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR'
}

function providerApiKey(provider) {
  return provider?.options?.apiKey || process.env[provider?.apiKeyEnv || ''] || 'sk-placeholder'
}

function providerBaseURL(provider) {
  return provider?.options?.baseURL || provider?.options?.baseUrl || provider?.baseUrl
}

function providerFetch(provider) {
  const options = provider?.options || {}
  const customFetch = options.fetch
  const timeout = options.timeout
  if (!customFetch && (typeof timeout !== 'number' || timeout <= 0)) return undefined
  return async (input, init = {}) => {
    const signals = []
    if (init.signal) signals.push(init.signal)
    if (typeof timeout === 'number' && timeout > 0) signals.push(AbortSignal.timeout(timeout))
    const signal = signals.length === 0 ? undefined : signals.length === 1 ? signals[0] : AbortSignal.any(signals)
    return (customFetch || fetch)(input, { ...init, signal })
  }
}

function providerSdkOptions(provider) {
  const fetchFn = providerFetch(provider)
  return {
    apiKey: providerApiKey(provider),
    baseURL: providerBaseURL(provider),
    maxRetries: provider?.options?.maxRetries ?? 0,
    ...(fetchFn ? { fetch: fetchFn } : {}),
  }
}

/**
 * 创建一个轻量 LLM 客户端
 * @param {object} [options]
 * @param {string} [options.providerKey] - provider key (e.g. 'mimo')
 * @param {string} [options.model]       - 模型名
 * @param {string} [options.system]      - 默认 system prompt
 * @param {number} [options.maxTokens]   - 默认 4096
 * @param {boolean} [options.fallback]   - 隐式 provider 失败时是否尝试其他已配置 provider
 */
export function createLLMClient(options = {}) {
  // resolution: explicit -> configured -> mimo default
  let providerKey = options.providerKey
  let provider = providerKey ? PROVIDERS[providerKey] : null
  let model = options.model

  if (!provider) {
    const cfg = findConfiguredProvider()
    if (cfg) {
      providerKey = cfg.providerKey
      provider = cfg.provider
      model = model || cfg.model
    }
  }
  if (!provider) {
    // last resort - try mimo via resolveProvider
    const r = resolveProvider(model || 'mimo')
    provider = r.provider
    providerKey = r.providerKey
    model = r.model
  }
  if (!model) model = provider.defaultModel

  const primary = { providerKey, provider, model }
  const allowFallback = options.fallback !== false && !options.providerKey && !options.model
  const fallbackSelections = allowFallback
    ? [primary, ...configuredSelections().filter(sel => selectionId(sel) !== selectionId(primary))]
    : [primary]

  const defaultSystem = options.system || 'You are a concise assistant. Reply with exactly what the user asked for.'
  const maxTokens = options.maxTokens || 4096

  async function generateWithSelection(selection, prompt, opts = {}) {
    const sys = opts.system || defaultSystem
    const mt = opts.maxTokens || maxTokens
    let text = ''
    for await (const ev of streamWithProvider({
      providerKey: selection.providerKey,
      provider: selection.provider,
      model: opts.model || selection.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: String(prompt) }] }],
      systemPrompt: sys,
      tools: [],
      maxTokens: mt,
      signal: opts.signal,
    })) {
      if (ev.type === 'text_delta') text += ev.data.text
    }
    return text
  }

  function candidatesFor(opts = {}) {
    // A per-call model override is explicit and may not exist on fallback providers.
    return opts.model ? [primary] : fallbackSelections
  }

  return {
    providerKey,
    provider,
    model,

    /**
     * 普通文本生成 (no tools)
     */
    async generate(prompt, opts = {}) {
      const diagnostics = []
      for (const selection of candidatesFor(opts)) {
        try {
          const text = await generateWithSelection(selection, prompt, opts)
          return {
            ok: true,
            text,
            providerKey: selection.providerKey,
            model: opts.model || selection.model,
            attempts: diagnostics.length + 1,
          }
        } catch (err) {
          diagnostics.push(`${selectionId(selection)}: ${err?.message || err}`)
          if (isAbortError(err, opts.signal)) break
        }
      }
      return {
        ok: false,
        error: diagnostics.join('; ') || 'LLM generation failed',
        text: '',
        providerKey,
        model: opts.model || model,
        attempts: diagnostics.length,
      }
    },

    /**
     * 让模型返回 JSON。
     *
     * B6 修复：优先用结构化输出路径——
     *   - OpenAI 兼容 provider：直接调 chat.completions.create 并传
     *     response_format:{type:'json_object'}，强制模型返回合法 JSON，
     *     不再依赖正则从散文里抠花括号。
     *   - Anthropic provider：用 tool_use 强制结构化（定义一个 emit 工具，
     *     其 input_schema 即目标 JSON 形状，tool_choice 强制调用）。
     *   - 兜底：回退到 generate()+正则提取（原行为）。
     * 这样即使模型输出含花括号的散文，结构化路径也能拿到合法 JSON。
     */
    async generateJson(prompt, opts = {}) {
      const sys = opts.system
        || 'You only respond with a valid JSON object. Do not include markdown, prose, or commentary.'

      for (const selection of candidatesFor(opts)) {
        // 路径 1：OpenAI 兼容 provider 的原生 JSON 模式
        const openaiResult = await this._generateJsonOpenAI(selection, prompt, sys, opts)
        if (openaiResult === STRUCTURED_FAILED) continue
        if (openaiResult !== STRUCTURED_UNSUPPORTED && openaiResult !== null) return openaiResult

        // 路径 2：Anthropic 的 tool-use 强制结构化
        const anthropicResult = await this._generateJsonAnthropic(selection, prompt, sys, opts)
        if (anthropicResult === STRUCTURED_FAILED) continue
        if (anthropicResult !== STRUCTURED_UNSUPPORTED && anthropicResult !== null) return anthropicResult

        // 路径 3：兜底——generate + 宽松 JSON 提取（最后手段）
        try {
          const text = await generateWithSelection(selection, prompt, { ...opts, system: sys })
          const parsed = this._extractJsonLoose(text || '')
          if (parsed !== null) return parsed
        } catch (err) {
          if (isAbortError(err, opts.signal)) return null
        }
      }
      return null
    },

    /**
     * OpenAI 兼容路径：用 response_format 强制 JSON。
     * 仅当 provider 是 OpenAI 协议且 OpenAI SDK 可用时尝试。
     * 返回 null 表示该路径不适用（让上层兜底）。
     */
    async _generateJsonOpenAI(selection, prompt, sys, opts) {
      try {
        // 判断是否 OpenAI 兼容协议（非 anthropic 协议）
        const isOpenAIProtocol = selection?.provider?.protocol === 'openai' && selection.provider?.baseUrl
        if (!isOpenAIProtocol) return STRUCTURED_UNSUPPORTED
        const OpenAIMod = await import('openai').catch(() => null)
        if (!OpenAIMod || !OpenAIMod.default) return STRUCTURED_UNSUPPORTED
        const OpenAI = OpenAIMod.default
        const client = new OpenAI(providerSdkOptions(selection.provider))
        const completion = await client.chat.completions.create({
          model: opts.model || selection.model,
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: String(prompt) },
          ],
          max_tokens: opts.maxTokens || 1024,
          response_format: { type: 'json_object' },
        }, { signal: opts.signal })
        const raw = completion?.choices?.[0]?.message?.content || ''
        const parsed = this._extractJsonLoose(raw)
        return parsed
      } catch {
        return STRUCTURED_FAILED
      }
    },

    /**
     * Anthropic 路径：用 tool_use 强制结构化 JSON。
     * 定义一个 emit 工具，其 input_schema 接受任意对象，tool_choice 强制调用，
     * 模型必须以工具入参形式返回结构化 JSON。
     * 返回 null 表示该路径不适用。
     */
    async _generateJsonAnthropic(selection, prompt, sys, opts) {
      try {
        const isAnthropicProtocol = selection?.provider?.protocol === 'anthropic'
        if (!isAnthropicProtocol) return STRUCTURED_UNSUPPORTED
        const AnthropicMod = await import('@anthropic-ai/sdk').catch(() => null)
        if (!AnthropicMod || !AnthropicMod.default) return STRUCTURED_UNSUPPORTED
        const Anthropic = AnthropicMod.default
        const client = new (Anthropic.messages?.bind ? Anthropic : Anthropic.default)(providerSdkOptions(selection.provider))
        const response = await client.messages.create({
          model: opts.model || selection.model,
          max_tokens: opts.maxTokens || 1024,
          system: sys,
          messages: [{ role: 'user', content: String(prompt) }],
          tools: [{
            name: 'emit_json',
            description: 'Emit the structured JSON result.',
            input_schema: {
              type: 'object',
              additionalProperties: true,
              properties: {
                decision: { type: 'string' },
                confidence: { type: 'number' },
                synthesis: { type: 'string' },
                contributions: { type: 'array', items: { type: 'object', additionalProperties: true } },
                dissent: { type: ['string', 'null'] },
              },
            },
          }],
          tool_choice: { type: 'tool', name: 'emit_json' },
        }, { signal: opts.signal })
        // 从 tool_use 块提取 input
        for (const block of response?.content || []) {
          if (block.type === 'tool_use' && block.input) {
            return block.input
          }
        }
        return null
      } catch {
        return STRUCTURED_FAILED
      }
    },

    /**
     * 宽松 JSON 提取（兜底）：去 markdown 围栏，取第一个 {...} 块。
     */
    _extractJsonLoose(raw) {
      const text = (raw || '').trim()
      const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
      const body = fenced ? fenced[1] : text
      const first = body.indexOf('{')
      const last = body.lastIndexOf('}')
      const candidate = first >= 0 && last > first ? body.slice(first, last + 1) : body
      try {
        return JSON.parse(candidate)
      } catch {
        return null
      }
    },
  }
}
