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
     * 让模型返回 JSON。从输出中提取第一个 JSON 对象。
     */
    async generateJson(prompt, opts = {}) {
      const sys = opts.system || 'You only respond with a valid JSON object. Do not include markdown, prose, or commentary.'
      const out = await this.generate(prompt, { ...opts, system: sys })
      if (!out.ok) return null
      const raw = (out.text || '').trim()
      const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
      const body = fenced ? fenced[1] : raw
      // try to locate the first {...} block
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
