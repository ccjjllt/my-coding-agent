// ============================================================
// LLM client adapter - small wrapper around providers.streamWithProvider
// Used by background tasks (recall, dream, distill, compose, swarm)
// that need to call the LLM independently from the main query loop.
// ============================================================

import { streamWithProvider, findConfiguredProvider, resolveProvider, PROVIDERS } from './providers.mjs'

/**
 * 创建一个轻量 LLM 客户端
 * @param {object} [options]
 * @param {string} [options.providerKey] - provider key (e.g. 'mimo')
 * @param {string} [options.model]       - 模型名
 * @param {string} [options.system]      - 默认 system prompt
 * @param {number} [options.maxTokens]   - 默认 4096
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

  const defaultSystem = options.system || 'You are a concise assistant. Reply with exactly what the user asked for.'
  const maxTokens = options.maxTokens || 4096

  return {
    providerKey,
    provider,
    model,

    /**
     * 普通文本生成 (no tools)
     */
    async generate(prompt, opts = {}) {
      const sys = opts.system || defaultSystem
      const mt = opts.maxTokens || maxTokens
      let text = ''
      try {
        for await (const ev of streamWithProvider({
          providerKey,
          model: opts.model || model,
          messages: [{ role: 'user', content: [{ type: 'text', text: String(prompt) }] }],
          systemPrompt: sys,
          tools: [],
          maxTokens: mt,
          signal: opts.signal,
        })) {
          if (ev.type === 'text_delta') text += ev.data.text
        }
      } catch (err) {
        return { ok: false, error: err.message, text: '' }
      }
      return { ok: true, text }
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

      // 路径 1：OpenAI 兼容 provider 的原生 JSON 模式
      const openaiResult = await this._generateJsonOpenAI(prompt, sys, opts)
      if (openaiResult !== null) return openaiResult

      // 路径 2：Anthropic 的 tool-use 强制结构化
      const anthropicResult = await this._generateJsonAnthropic(prompt, sys, opts)
      if (anthropicResult !== null) return anthropicResult

      // 路径 3：兜底——generate + 正则提取（原行为，最后手段）
      const out = await this.generate(prompt, { ...opts, system: sys })
      if (!out.ok) return null
      return this._extractJsonLoose(out.text || '')
    },

    /**
     * OpenAI 兼容路径：用 response_format 强制 JSON。
     * 仅当 provider 是 OpenAI 协议且 OpenAI SDK 可用时尝试。
     * 返回 null 表示该路径不适用（让上层兜底）。
     */
    async _generateJsonOpenAI(prompt, sys, opts) {
      try {
        // 判断是否 OpenAI 兼容协议（非 anthropic 协议）
        const isOpenAIProtocol = providerKey
          && providerKey !== 'anthropic'
          && providerKey !== 'mimo_anthropic'
          && provider?.baseUrl
        if (!isOpenAIProtocol) return null
        const OpenAIMod = await import('openai').catch(() => null)
        if (!OpenAIMod || !OpenAIMod.default) return null
        const OpenAI = OpenAIMod.default
        const client = new OpenAI({
          apiKey: provider.options?.apiKey || process.env[provider.apiKeyEnv || ''] || 'sk-placeholder',
          baseURL: provider.baseUrl,
          maxRetries: 0,
        })
        const completion = await client.chat.completions.create({
          model: opts.model || model,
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
        return null
      }
    },

    /**
     * Anthropic 路径：用 tool_use 强制结构化 JSON。
     * 定义一个 emit 工具，其 input_schema 接受任意对象，tool_choice 强制调用，
     * 模型必须以工具入参形式返回结构化 JSON。
     * 返回 null 表示该路径不适用。
     */
    async _generateJsonAnthropic(prompt, sys, opts) {
      try {
        const isAnthropicProtocol = providerKey === 'anthropic' || providerKey === 'mimo_anthropic'
        if (!isAnthropicProtocol) return null
        const AnthropicMod = await import('@anthropic-ai/sdk').catch(() => null)
        if (!AnthropicMod || !AnthropicMod.default) return null
        const Anthropic = AnthropicMod.default
        const client = new (Anthropic.messages?.bind ? Anthropic : Anthropic.default)({
          apiKey: provider.options?.apiKey || process.env[provider.apiKeyEnv || ''] || 'sk-placeholder',
          baseURL: provider.baseUrl,
          maxRetries: 0,
        })
        const response = await client.messages.create({
          model: opts.model || model,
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
        return null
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
