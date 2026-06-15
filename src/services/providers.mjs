// ============================================================
// 多模型提供商支持
// DeepSeek, GLM, Kimi, MiniMax, MiMo, Anthropic
// ============================================================

import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { withRetry } from './retry.mjs'
import { assertSafeToolName, assertSafeToolUseId } from '../utils/extensionNames.mjs'

export const DEFAULT_PROVIDER_CONNECT_RETRIES = 2

/**
 * @typedef {Object} ProviderConfig
 * @property {string} name - 提供商名�?
 * @property {string} baseUrl - API 基础 URL
 * @property {string} apiKeyEnv - 环境变量�?
 * @property {'anthropic'|'openai'} protocol - API 协议类型
 * @property {string[]} models - 支持的模型列�?
 * @property {string} defaultModel - 默认模型
 * @property {Object} [extra] - 额外配置
 */

/** 内置提供商注册表 */
export const PROVIDERS = {
  // ── Anthropic 原生 ──────────────────────────────────────────
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    protocol: 'anthropic',
    models: [
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-haiku-4-5-20251001',
      'claude-3-5-sonnet-20241022',
    ],
    defaultModel: 'claude-sonnet-4-20250514',
    contextWindow: 200_000,
  },

  // ── MiMo (Anthropic 兼容) ───────────────────────────────────
  mimo_anthropic: {
    name: 'MiMo (Anthropic)',
    baseUrl: 'https://token-plan-cn.xiaomimimo.com/anthropic',
    apiKeyEnv: 'MIMO_API_KEY',
    protocol: 'anthropic',
    models: ['mimo-v2.5-pro', 'mimo-v2.5-flash'],
    defaultModel: 'mimo-v2.5-pro',
    contextWindow: 1_000_000,
  },

  // ── DeepSeek (OpenAI 兼容) ──────────────────────────────────
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    protocol: 'openai',
    models: ['deepseek-chat', 'deepseek-coder', 'deepseek-reasoner'],
    defaultModel: 'deepseek-chat',
    contextWindow: 128_000,
  },

  // ── GLM / 智谱 (OpenAI 兼容) ───────────────────────────────
  glm: {
    name: 'GLM (智谱)',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiKeyEnv: 'GLM_API_KEY',
    protocol: 'openai',
    models: ['glm-4-plus', 'glm-4-flash', 'glm-4-long', 'glm-4-air'],
    defaultModel: 'glm-4-plus',
    contextWindow: 128_000,
  },

  // ── Kimi / 月之暗面 (OpenAI 兼容) ──────────────────────────
  kimi: {
    name: 'Kimi (月之暗面)',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiKeyEnv: 'KIMI_API_KEY',
    protocol: 'openai',
    models: ['moonshot-v1-128k', 'moonshot-v1-32k', 'moonshot-v1-8k'],
    defaultModel: 'moonshot-v1-128k',
    contextWindow: 128_000,
  },

  // ── MiniMax (OpenAI 兼容) ──────────────────────────────────
  minimax: {
    name: 'MiniMax',
    baseUrl: 'https://api.minimax.chat/v1',
    apiKeyEnv: 'MINIMAX_API_KEY',
    protocol: 'openai',
    models: ['MiniMax-M2.7', 'MiniMax-M2.7-highspeed', 'MiniMax-M3', 'MiniMax-Text-01', 'abab6.5s-chat'],
    defaultModel: 'MiniMax-M2.7',
    contextWindow: 256_000,
  },

  // ── MiMo (OpenAI 兼容) ─────────────────────────────────────
  mimo: {
    name: 'MiMo (OpenAI)',
    baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1',
    apiKeyEnv: 'MIMO_API_KEY',
    protocol: 'openai',
    models: ['mimo-v2.5-pro', 'mimo-v2.5-flash'],
    defaultModel: 'mimo-v2.5-pro',
    contextWindow: 1_000_000,
  },
}

function cloneProvider(provider) {
  return {
    ...provider,
    models: [...(provider.models || [])],
    options: { ...(provider.options || {}) },
  }
}

function providerOptionsFromConfig(config, providerKey) {
  const entry = config?.provider?.[providerKey]
  if (!entry || typeof entry !== 'object') return {}
  const rawOptions = entry.options || {}
  const passthroughOptions = {}
  for (const key of ['apiKey', 'baseURL', 'baseUrl', 'enterpriseUrl', 'timeout', 'chunkTimeout', 'fetch', 'maxRetries', 'includeUsage']) {
    if (rawOptions[key] !== undefined) passthroughOptions[key] = rawOptions[key]
  }
  return {
    ...passthroughOptions,
    ...(entry.apiKey ? { apiKey: entry.apiKey } : {}),
    ...(entry.baseURL ? { baseURL: entry.baseURL } : {}),
    ...(entry.baseUrl ? { baseURL: entry.baseUrl } : {}),
    ...(entry.enterpriseUrl ? { enterpriseUrl: entry.enterpriseUrl } : {}),
    ...(entry.timeout !== undefined ? { timeout: entry.timeout } : {}),
    ...(entry.chunkTimeout !== undefined ? { chunkTimeout: entry.chunkTimeout } : {}),
  }
}

// 从环境变量读取 provider 覆盖值。约定：每个 provider 的 apiKeyEnv 形如
// `<PREFIX>_API_KEY`，则同前缀的 `<PREFIX>_BASE_URL` 覆盖 baseUrl，
// `<PREFIX>_API_KEY` 已由调用方处理。这样 .env 里写
// `ANTHROPIC_BASE_URL=...` 即可让网关生效，无需改 chovy.json。
function envOverridesForProvider(provider) {
  if (!provider?.apiKeyEnv) return {}
  const prefix = provider.apiKeyEnv.replace(/_API_KEY$/i, '')
  const out = {}
  const baseUrlEnv = `${prefix}_BASE_URL`
  const baseUrlValue = process.env[baseUrlEnv]
  if (baseUrlValue) out.baseURL = baseUrlValue
  return out
}

function providerAllowed(providerKey, config = {}) {
  const disabled = new Set(config.disabled_providers || [])
  if (disabled.has(providerKey)) return false
  if (Array.isArray(config.enabled_providers) && config.enabled_providers.length > 0) {
    return config.enabled_providers.includes(providerKey)
  }
  return true
}

function withConfig(providerKey, provider, config = {}, extraOptions = {}) {
  const next = cloneProvider(provider)
  // 优先级（从低到高）：内置默认 → 环境变量覆盖（<PREFIX>_BASE_URL）→ 显式 config → extraOptions
  const envOpts = envOverridesForProvider(provider)
  const configOpts = providerOptionsFromConfig(config, providerKey)
  next.options = {
    ...next.options,
    ...envOpts,
    ...configOpts,
    ...extraOptions,
  }
  next.baseUrl = next.options.baseURL || next.options.baseUrl || next.baseUrl
  return next
}

function splitModelRef(input) {
  if (!input || typeof input !== 'string') return null
  const idx = input.indexOf('/')
  if (idx <= 0) return null
  return { providerKey: input.slice(0, idx), model: input.slice(idx + 1) }
}

function tagSuffixLength(text, tag) {
  const lower = text.toLowerCase()
  for (let len = Math.min(tag.length - 1, lower.length); len > 0; len -= 1) {
    if (tag.startsWith(lower.slice(-len))) return len
  }
  return 0
}

function createThinkTagFilter() {
  return { inThink: false, pending: '', justClosedThink: false }
}

function pushVisibleText(visible, text, state) {
  const next = state.justClosedThink ? text.replace(/^\s+/, '') : text
  state.justClosedThink = false
  if (next) visible.push(next)
}

/**
 * 从一段文本里分离「可见正文」与「think 块内容」。
 * D5：此前 <think>...</think> 的内容被剥离后直接丢弃；现在把它原样返回到
 * result.thinking，由上层（OpenAI 协议流）作为 thinking_delta 发出，
 * 让 TUI 能渲染推理块。
 *
 * @returns {{ visible: string[], thinking: string[] }}
 */
function splitThinkFromText(text, state) {
  const startTag = '<think>'
  const endTag = '</think>'
  const visible = []
  const thinking = []
  const input = state.pending + text
  state.pending = ''
  let index = 0

  while (index < input.length) {
    const lower = input.toLowerCase()

    if (state.inThink) {
      const end = lower.indexOf(endTag, index)
      if (end === -1) {
        const rest = input.slice(index)
        const keep = tagSuffixLength(rest, endTag)
        state.pending = keep ? rest.slice(-keep) : ''
        // 流式：未闭合的 think 内容也应当发出（推理可能跨多个 chunk）
        if (rest.length - keep > 0) thinking.push(rest.slice(0, rest.length - keep))
        return { visible, thinking }
      }
      // 闭合 tag 前的内容（若有）归入 thinking
      if (end > index) thinking.push(input.slice(index, end))
      state.inThink = false
      state.justClosedThink = true
      index = end + endTag.length
      continue
    }

    const start = lower.indexOf(startTag, index)
    if (start !== -1) {
      const plain = input.slice(index, start)
      pushVisibleText(visible, plain, state)
      state.inThink = true
      index = start + startTag.length
      continue
    }

    const rest = input.slice(index)
    const keep = tagSuffixLength(rest, startTag)
    const plain = keep ? rest.slice(0, -keep) : rest
    pushVisibleText(visible, plain, state)
    state.pending = keep ? rest.slice(-keep) : ''
    return { visible, thinking }
  }

  return { visible, thinking }
}

/** 旧 API 兼容：只返回可见文本（think 内容会进入 thinking 通道）。 */
function visibleTextFromThinkTags(text, state) {
  return splitThinkFromText(text, state).visible
}

function flushVisibleTextFilter(state) {
  // flush 时若仍处于 think 内，把残余 thinking 内容交还（让 thinking 通道收尾）
  if (state.inThink) {
    const pending = state.pending
    state.pending = ''
    state.inThink = false
    return pending ? { visible: [], thinking: [pending] } : { visible: [], thinking: [] }
  }
  const text = state.pending
  state.pending = ''
  return text ? { visible: [text], thinking: [] } : { visible: [], thinking: [] }
}

/**
 * 找到第一个已配置 API Key 的提供商
 */
export function findConfiguredProvider(config = {}) {
  const preferred = ['mimo_anthropic', 'mimo', 'anthropic', 'deepseek', 'glm', 'kimi', 'minimax']
  for (const key of preferred) {
    const p = PROVIDERS[key]
    if (!p || !providerAllowed(key, config)) continue
    const configured = withConfig(key, p, config)
    if (configured.options.apiKey || process.env[p.apiKeyEnv]) {
      return { provider: configured, model: configured.defaultModel, providerKey: key }
    }
  }
  for (const [key, p] of Object.entries(PROVIDERS)) {
    if (!providerAllowed(key, config)) continue
    const configured = withConfig(key, p, config)
    if (configured.options.apiKey || process.env[p.apiKeyEnv]) {
      return { provider: configured, model: configured.defaultModel, providerKey: key }
    }
  }
  return null
}

/**
 * 根据 provider 名称�?model 名称自动解析提供�?
 * @param {string} providerOrModel - �?"deepseek", "deepseek-chat", "mimo", "mimo-v2.5-pro"
 * @returns {{ provider: ProviderConfig, model: string }}
 */
export function resolveProvider(providerOrModel = '', config = {}) {
  const rawInput = String(providerOrModel || config.model || '').trim()
  const modelRef = splitModelRef(rawInput)
  if (modelRef) {
    const key = modelRef.providerKey.toLowerCase()
    if (!providerAllowed(key, config)) throw new Error(`Provider disabled by config: ${key}`)
    if (PROVIDERS[key]) {
      const p = withConfig(key, PROVIDERS[key], config)
      return { provider: p, model: modelRef.model || p.defaultModel, providerKey: key }
    }
  }

  const input = rawInput.toLowerCase()

  // MiMo model names default to the Anthropic-compatible endpoint, which is the validated live path.
  if (input.startsWith('mimo-')) {
    if (providerAllowed('mimo_anthropic', config)) {
      const p = PROVIDERS.mimo_anthropic
      const matchedModel = p.models.find(m => m.toLowerCase() === input) || p.defaultModel
      return { provider: withConfig('mimo_anthropic', p, config), model: matchedModel, providerKey: 'mimo_anthropic' }
    }
  }

  // 1. 直接匹配提供商名
  if (PROVIDERS[input]) {
    if (!providerAllowed(input, config)) throw new Error(`Provider disabled by config: ${input}`)
    const p = PROVIDERS[input]
    return { provider: withConfig(input, p, config), model: p.defaultModel, providerKey: input }
  }

  // 2. 模糊匹配（如 "deepseek-chat" �?deepseek�?
  const providerEntries = Object.entries(PROVIDERS).sort(([a], [b]) => {
    if (a === 'mimo') return -1
    if (b === 'mimo') return 1
    return 0
  })
  for (const [key, p] of providerEntries) {
    if (!providerAllowed(key, config)) continue
    if (input.startsWith(key) || p.models.some(m => m.toLowerCase() === input)) {
      const matchedModel = p.models.find(m => m.toLowerCase() === input) || p.defaultModel
      return { provider: withConfig(key, p, config), model: matchedModel, providerKey: key }
    }
  }

  // 3. 匹配 model 名称中的关键�?
  const keywordMap = {
    'deepseek': 'deepseek',
    'glm': 'glm',
    'chatglm': 'glm',
    'moonshot': 'kimi',
    'kimi': 'kimi',
    'minimax': 'minimax',
    'abab': 'minimax',
    'mimo': 'mimo_anthropic',
    'claude': 'anthropic',
  }
  for (const [keyword, providerKey] of Object.entries(keywordMap)) {
    if (input.includes(keyword)) {
      if (!providerAllowed(providerKey, config)) continue
      const p = PROVIDERS[providerKey]
      const matchedModel = p.models.find(m => m.toLowerCase() === input) || p.defaultModel
      return { provider: withConfig(providerKey, p, config), model: matchedModel, providerKey }
    }
  }

  // 4. 默认：自动检测已配置 Key 的提供商，都没有�?fallback Anthropic
  const configured = findConfiguredProvider(config)
  return configured || { provider: withConfig('anthropic', PROVIDERS.anthropic, config), model: rawInput || PROVIDERS.anthropic.defaultModel, providerKey: 'anthropic' }
}

/**
 * 获取 API Key
 */
function getApiKey(provider) {
  const key = provider.options?.apiKey || process.env[provider.apiKeyEnv]
  if (!key) {
    throw new Error(
      `Missing ${provider.apiKeyEnv} environment variable.\n` +
      `Set ${provider.apiKeyEnv}=your-key in .env`
    )
  }
  return key
}

function wrapSSE(res, ms, ctl) {
  if (typeof ms !== 'number' || ms <= 0) return res
  if (!res.body) return res
  if (!res.headers.get('content-type')?.includes('text/event-stream')) return res

  const reader = res.body.getReader()
  const body = new ReadableStream({
    async pull(controller) {
      const part = await new Promise((resolve, reject) => {
        const id = setTimeout(() => {
          const err = new Error('SSE read timed out')
          ctl.abort(err)
          void reader.cancel(err)
          reject(err)
        }, ms)
        reader.read().then(
          value => { clearTimeout(id); resolve(value) },
          err => { clearTimeout(id); reject(err) },
        )
      })
      if (part.done) {
        controller.close()
        return
      }
      controller.enqueue(part.value)
    },
    async cancel(reason) {
      ctl.abort(reason)
      await reader.cancel(reason)
    },
  })

  return new Response(body, { headers: res.headers, status: res.status, statusText: res.statusText })
}

function createProviderFetch(provider) {
  const options = provider.options || {}
  const timeout = options.timeout === undefined ? 300_000 : options.timeout
  const chunkTimeout = options.chunkTimeout === undefined ? 480_000 : options.chunkTimeout
  const customFetch = options.fetch || fetch

  return async (input, init = {}) => {
    const signals = []
    if (init.signal) signals.push(init.signal)
    if (timeout !== false && typeof timeout === 'number' && timeout > 0) {
      signals.push(AbortSignal.timeout(timeout))
    }
    const chunkCtl = chunkTimeout !== false && typeof chunkTimeout === 'number' && chunkTimeout > 0
      ? new AbortController()
      : null
    if (chunkCtl) signals.push(chunkCtl.signal)
    const signal = signals.length === 0 ? undefined : signals.length === 1 ? signals[0] : AbortSignal.any(signals)
    const res = await customFetch(input, { ...init, signal })
    return chunkCtl ? wrapSSE(res, chunkTimeout, chunkCtl) : res
  }
}

function toolsToAnthropicSchema(tools) {
  if (!tools || !tools.length) return []
  return tools.map(tool => {
    assertSafeToolName(tool?.name, 'Tool name')
    return {
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }
  })
}

function toolsToOpenAISchema(tools) {
  if (!tools || !tools.length) return []
  return tools.map(tool => {
    assertSafeToolName(tool?.name, 'Tool name')
    return {
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }
  })
}

function assertSafeToolUseHistory(messages) {
  for (const msg of messages || []) {
    for (const block of msg.content || []) {
      if (block?.type === 'tool_use') {
        assertSafeToolUseId(block.id, 'Tool use history id')
        assertSafeToolName(block.name, 'Tool use history name')
      } else if (block?.type === 'tool_result') {
        assertSafeToolUseId(block.tool_use_id, 'Tool result history id')
      }
    }
  }
}

/**
 * 创建 Anthropic 协议客户�?
 */
function createAnthropicStream(provider, model, messages, systemPrompt, tools, maxTokens, signal) {
  assertSafeToolUseHistory(messages)

  const client = new Anthropic({
    apiKey: getApiKey(provider),
    baseURL: provider.baseUrl,
    fetch: createProviderFetch(provider),
    maxRetries: 0,
  })

  const apiTools = toolsToAnthropicSchema(tools)

  // 将 system prompt 统一转换为 Anthropic 数组格式 [{type:'text', text:'...'}]。
  // 官方 API 同时接受 string 与 array，但部分第三方 Anthropic 兼容网关
  // (如 xxapi.ai789.icu) 仅接受 array 形式，传 string 会返回 400
  // "Mismatch type []***.AnthropicSystemMessage with value string"。
  // 数组形式是官方文档标准，对所有合规网关兼容。
  const systemPayload = systemPrompt
    ? [{ type: 'text', text: systemPrompt }]
    : undefined

  return client.messages.stream({
    model,
    max_tokens: maxTokens,
    ...(systemPayload ? { system: systemPayload } : {}),
    messages,
    ...(apiTools.length ? { tools: apiTools } : {}),
  }, { signal })
}

/**
 * 创建 OpenAI 协议客户�?
 */
async function createOpenAIStream(provider, model, messages, systemPrompt, tools, maxTokens, signal) {
  assertSafeToolUseHistory(messages)

  const client = new OpenAI({
    apiKey: getApiKey(provider),
    baseURL: provider.baseUrl,
    fetch: createProviderFetch(provider),
    maxRetries: 0,
  })

  // 转换 messages 格式：将 tool_result 块转�?OpenAI 格式
  const openaiMessages = [{ role: 'system', content: systemPrompt }]
  for (const msg of messages || []) {
    if (msg.role === 'assistant') {
      // 助手消息：OpenAI 要求工具调用通过 tool_calls 字段回放
      const textParts = []
      const toolCalls = []
      for (const block of msg.content) {
        if (block.type === 'text') {
          textParts.push(block.text || '')
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: {
              name: block.name,
              arguments: JSON.stringify(block.input),
            },
          })
        }
      }
      openaiMessages.push({
        role: 'assistant',
        content: textParts.join('\n') || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      })
    } else if (msg.role === 'user') {
      // 用户消息：处�?tool_result �?text
      const content = []
      for (const block of msg.content) {
        if (block.type === 'text') {
          content.push(block.text)
        } else if (block.type === 'tool_result') {
          openaiMessages.push({
            role: 'tool',
            tool_call_id: block.tool_use_id,
            content: typeof block.content === 'string' ? block.content : JSON.stringify(block.content),
          })
        }
      }
      if (content.length > 0) {
        openaiMessages.push({ role: 'user', content: content.join('\n') })
      }
    }
  }

  // 转换工具定义
  const openaiTools = toolsToOpenAISchema(tools)

  const includeUsage = provider.options?.includeUsage !== false
  const stream = await client.chat.completions.create({
    model,
    max_tokens: maxTokens,
    messages: openaiMessages,
    ...(openaiTools.length ? { tools: openaiTools } : {}),
    ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
    stream: true,
  }, { signal })

  return stream
}

async function createProviderStreamWithRetry(createStream, provider, signal) {
  const options = provider.options || {}
  const maxRetries = options.maxRetries === undefined
    ? DEFAULT_PROVIDER_CONNECT_RETRIES
    : Math.max(0, Number(options.maxRetries) || 0)
  return withRetry(
    () => createStream(),
    {
      maxRetries,
      signal,
      sleepFn: options.retrySleepFn,
      onRetry: options.onRetry,
    },
  )
}

/**
 * 统一流式调用接口（适配 Anthropic �?OpenAI 协议�?
 * @returns {AsyncGenerator<{type: string, data: any}>}
 */
export async function* streamWithProvider({
  providerKey,
  provider: providerOverride,
  model: modelOverride,
  messages,
  systemPrompt,
  tools,
  maxTokens = 8192,
  signal,
}) {
  const provider = providerOverride || PROVIDERS[providerKey] || PROVIDERS.anthropic
  const model = modelOverride || provider.defaultModel

  if (provider.protocol === 'anthropic') {
    yield* streamAnthropicProtocol(provider, model, messages, systemPrompt, tools, maxTokens, signal)
  } else {
    yield* streamOpenAIProtocol(provider, model, messages, systemPrompt, tools, maxTokens, signal)
  }
}

/**
 * Anthropic 协议流式输出
 */
async function* streamAnthropicProtocol(provider, model, messages, systemPrompt, tools, maxTokens, signal) {
  const stream = await createProviderStreamWithRetry(
    () => createAnthropicStream(provider, model, messages, systemPrompt, tools, maxTokens, signal),
    provider,
    signal,
  )

  // D5：跟踪当前内容块类型，content_block_stop 时按类型发对应的 stop 事件
  let currentBlockType = null

  for await (const event of stream) {
    if (signal?.aborted) {
      yield { type: 'aborted', data: null }
      return
    }

    switch (event.type) {
      case 'content_block_start':
        currentBlockType = event.content_block?.type || null
        if (event.content_block.type === 'text') {
          yield { type: 'text_start', data: { text: '' } }
        } else if (event.content_block.type === 'tool_use') {
          assertSafeToolUseId(event.content_block.id, 'Provider tool use id')
          assertSafeToolName(event.content_block.name, 'Provider tool use name')
          yield { type: 'tool_use_start', data: { id: event.content_block.id, name: event.content_block.name, input: {} } }
        } else if (event.content_block.type === 'thinking') {
          // D5：扩展思考（extended thinking）块开始
          yield { type: 'thinking_start', data: { text: '' } }
        } else if (event.content_block.type === 'redacted_thinking') {
          // 加密的思考块（无明文内容，仅 data 占位）
          yield { type: 'thinking_start', data: { text: '' } }
        }
        break
      case 'content_block_delta':
        if (event.delta.type === 'text_delta') {
          yield { type: 'text_delta', data: { text: event.delta.text } }
        } else if (event.delta.type === 'input_json_delta') {
          yield { type: 'input_json_delta', data: { partial: event.delta.partial_json } }
        } else if (event.delta.type === 'thinking_delta') {
          // D5：扩展思考增量
          yield { type: 'thinking_delta', data: { text: event.delta.thinking } }
        } else if (event.delta.type === 'signature_delta') {
          // 签名增量：透传，下游忽略（仅 thinking 块校验用）
        }
        break
      case 'content_block_stop':
        // D5：按块类型发对应的 stop（thinking 块→thinking_stop；其余→content_block_stop）
        if (currentBlockType === 'thinking' || currentBlockType === 'redacted_thinking') {
          yield { type: 'thinking_stop', data: {} }
        }
        yield { type: 'content_block_stop', data: null }
        currentBlockType = null
        break
      case 'message_stop':
        yield { type: 'message_stop', data: null }
        break
      case 'message_delta':
        if (event.delta.stop_reason) {
          yield { type: 'stop', data: { reason: event.delta.stop_reason } }
        }
        break
    }
  }

  // P1-P3 修复：finalMessage() 在流被中止（用户取消/超时信号恰在流末尾触发）时可能挂起或抛
  // AbortError。若不捕获，会在非 TUI 调用方（子代理、Coordinator）路径上逃逸为 unhandled rejection。
  // 中止时优雅地结束；其余错误正常向上传播。
  let finalMessage
  try {
    finalMessage = await stream.finalMessage()
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') {
      yield { type: 'aborted', data: null }
      return
    }
    throw err
  }
  yield { type: 'message_complete', data: finalMessage }

  // 提取 usage
  if (finalMessage.usage) {
    yield { type: 'usage', data: finalMessage.usage }
  }
}

/**
 * OpenAI 协议流式输出（统一转换为内部事件格式）
 */
async function* streamOpenAIProtocol(provider, model, messages, systemPrompt, tools, maxTokens, signal) {
  const stream = await createProviderStreamWithRetry(
    () => createOpenAIStream(provider, model, messages, systemPrompt, tools, maxTokens, signal),
    provider,
    signal,
  )

  const toolCalls = new Map()
  const toolOrder = []
  let fullContent = []
  let textStarted = false
  // D5：thinking 块（OpenAI 兼容 provider 的 reasoning_content 字段，或 <think> 标签内内容）。
  // 当前 thinking 块对象在 start 时即推入 fullContent（保证顺序：thinking 先于其后的 text），
  // 后续 delta 累加到同一对象的 .thinking 字段。
  let thinkingStarted = false
  let thinkingBlock = null

  const thinkFilter = createThinkTagFilter()
  function* emitVisibleText(textParts) {
    for (const text of textParts) {
      if (!text) continue
      if (!textStarted) {
        textStarted = true
        yield { type: 'text_start', data: { text: '' } }
      }
      yield { type: 'text_delta', data: { text } }
      fullContent.push({ type: 'text', text })
    }
  }
  /** D5：把推理内容作为 thinking_delta 发出；start 时推入 fullContent 占位，delta 累加到同一对象。 */
  function* emitThinking(textParts) {
    for (const text of textParts) {
      if (!text) continue
      if (!thinkingStarted) {
        thinkingStarted = true
        thinkingBlock = { type: 'thinking', thinking: '' }
        fullContent.push(thinkingBlock)
        yield { type: 'thinking_start', data: { text: '' } }
      }
      thinkingBlock.thinking += text
      yield { type: 'thinking_delta', data: { text } }
    }
  }

  // P1-P1 修复：部分 OpenAI 兼容网关（GLM/Kimi/MiniMax 某些版本）在 argument delta
  // 里省略 tc.index，导致参数落到 toolOrder.length（新幻影条目），真实工具收到空参数 {}。
  // 维护 lastToolIndex，缺失 index 时回退到最近一次工具调用。
  let lastToolIndex = null
  const getToolCall = (tc) => {
    const key = tc.index ?? lastToolIndex ?? toolOrder.length
    if (!toolCalls.has(key)) {
      const id = tc.id || `call_${Date.now()}_${key}`
      assertSafeToolUseId(id, 'Provider tool use id')
      toolCalls.set(key, { id, name: '', arguments: '', started: false })
      toolOrder.push(key)
    }
    lastToolIndex = key
    const call = toolCalls.get(key)
    if (tc.id) {
      assertSafeToolUseId(tc.id, 'Provider tool use id')
      call.id = tc.id
    }
    return call
  }

  for await (const chunk of stream) {
    if (signal?.aborted) {
      yield { type: 'aborted', data: null }
      return
    }

    if (chunk.usage) {
      yield { type: 'usage', data: chunk.usage }
    }

    const delta = chunk.choices[0]?.delta
    if (!delta) continue

    // 文本内容（可能内含 <think> 标签 → 拆分为 visible + thinking）
    if (delta.content) {
      const { visible, thinking } = splitThinkFromText(delta.content, thinkFilter)
      yield* emitThinking(thinking)
      yield* emitVisibleText(visible)
    }

    // D5：OpenAI 兼容 provider（DeepSeek/GLM/Kimi/MiniMax）在 reasoning_content（或 reasoning）
    // 字段里携带推理过程。直接作为 thinking_delta 发出。
    const reasoning = delta.reasoning_content ?? delta.reasoning
    if (reasoning) {
      yield* emitThinking([reasoning])
    }

    // 工具调用
    if (delta.tool_calls) {
      for (const tc of delta.tool_calls) {
        const call = getToolCall(tc)
        if (tc.function?.name) {
          assertSafeToolName(tc.function.name, 'Provider tool use name')
          call.name = tc.function.name
          if (!call.started) {
            call.started = true
            yield { type: 'tool_use_start', data: { id: call.id, name: call.name, input: {} } }
          }
        }
        if (tc.function?.arguments) {
          call.arguments += tc.function.arguments
          yield { type: 'input_json_delta', data: { id: call.id, partial: tc.function.arguments } }
        }
      }
    }

    // 完成原因
    if (chunk.choices[0]?.finish_reason === 'tool_calls') {
      const flushed = flushVisibleTextFilter(thinkFilter)
      yield* emitThinking(flushed.thinking)
      yield* emitVisibleText(flushed.visible)
      // P1-P2 修复：flushVisibleTextFilter 可能在工具调用前回吐可见文本（如 think 标签尾部），
      // 此时 textStarted=true 但工具分支只对工具项发 content_block_stop，文本块未闭合，
      // 导致下游按 start/stop 配对的渲染器失配。这里补发文本块 stop。
      if (textStarted) {
        yield { type: 'content_block_stop', data: null }
        textStarted = false
      }
      // D5：闭合 thinking 块（block 已在 start 时推入 fullContent）
      if (thinkingStarted) {
        yield { type: 'thinking_stop', data: {} }
        thinkingStarted = false
        thinkingBlock = null
      }
      for (const key of toolOrder) {
        const call = toolCalls.get(key)
        if (!call || !call.name) continue
        let parsedArgs = {}
        try {
          parsedArgs = JSON.parse(call.arguments || '{}')
        } catch (err) {
          throw new Error(`Invalid JSON arguments for OpenAI-compatible tool "${call.name}" (${call.id}): ${err.message}`)
        }
        fullContent.push({ type: 'tool_use', id: call.id, name: call.name, input: parsedArgs })
        yield { type: 'content_block_stop', data: null }
      }
      yield { type: 'stop', data: { reason: 'tool_use' } }
    } else if (chunk.choices[0]?.finish_reason === 'stop') {
      const flushed = flushVisibleTextFilter(thinkFilter)
      yield* emitThinking(flushed.thinking)
      yield* emitVisibleText(flushed.visible)
      if (textStarted) yield { type: 'content_block_stop', data: null }
      // D5：闭合 thinking 块（block 已在 start 时推入 fullContent）
      if (thinkingStarted) {
        yield { type: 'thinking_stop', data: {} }
        thinkingStarted = false
        thinkingBlock = null
      }
      yield { type: 'stop', data: { reason: 'end_turn' } }
    }
  }

  // 构造等价的 Anthropic finalMessage 格式
  {
    const flushed = flushVisibleTextFilter(thinkFilter)
    yield* emitThinking(flushed.thinking)
    yield* emitVisibleText(flushed.visible)
    // D5：若结束时仍有未闭合的 thinking（未遇到 finish_reason 分支），补发 stop
    if (thinkingStarted) {
      yield { type: 'thinking_stop', data: {} }
      thinkingStarted = false
      thinkingBlock = null
    }
  }

  yield {
    type: 'message_complete',
    data: {
      role: 'assistant',
      content: fullContent,
      stop_reason: fullContent.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    },
  }
}
