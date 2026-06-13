// ============================================================
// runAgent - Agent execution engine (async generator)
// ============================================================

import { v4 as uuidv4 } from 'uuid'
import { resolveAgentTools } from './agentToolUtils.mjs'
import { getBuiltInAgent } from './builtInAgents.mjs'
import { ONE_SHOT_BUILTIN_AGENT_TYPES, MODEL_ALIASES } from './constants.mjs'
import { loadAgentMemoryPrompt } from './memory/agentMemory.mjs'
import { PermissionContext } from '../services/permission.mjs'
import { buildAgentPrompt } from '../system-prompt/builder.mjs'
import { QueryEngine } from '../query/QueryEngine.mjs'
import { assembleToolPool, getAllTools } from '../tools/index.mjs'
import { findConfiguredProvider, PROVIDERS, resolveProvider } from '../services/providers.mjs'

function getAgentWorkMode(agentDef) {
  if (agentDef.workMode) return agentDef.workMode
  if (agentDef.agentType === 'Explore') return 'explore'
  if (agentDef.agentType === 'Plan') return 'plan'
  return 'general'
}

function createAgentId() {
  return uuidv4().slice(0, 8)
}

export function resolveAgentModel(model, parentModel) {
  if (!model || model === 'inherit') return parentModel
  return MODEL_ALIASES[model] || model
}

function isAnthropicModel(model) {
  return String(model || '').toLowerCase().includes('claude')
}

function buildAgentProviderConfig(agentDef, config = {}) {
  const providerKey = agentDef.providerKey || agentDef.provider
  if (!providerKey) return config

  const current = config.provider?.[providerKey] || {}
  return {
    ...config,
    provider: {
      ...(config.provider || {}),
      [providerKey]: {
        ...current,
        ...(agentDef.apiKey ? { apiKey: agentDef.apiKey } : {}),
        ...(agentDef.baseURL ? { baseURL: agentDef.baseURL } : {}),
        ...(agentDef.baseUrl ? { baseURL: agentDef.baseUrl } : {}),
      },
    },
  }
}

export function resolveAgentRuntime({ agentDef, parentModel, parentProvider, parentProviderKey, config = {} }) {
  const agentConfig = buildAgentProviderConfig(agentDef, config)
  const explicitProviderKey = agentDef.providerKey || agentDef.provider
  const hasOwnModel = agentDef.model && agentDef.model !== 'inherit'

  if (hasOwnModel) {
    if (MODEL_ALIASES[agentDef.model] && !explicitProviderKey && !isAnthropicModel(parentModel) && parentProvider && parentProviderKey) {
      return { provider: parentProvider, providerKey: parentProviderKey, model: parentModel }
    }
    const model = resolveAgentModel(agentDef.model, parentModel)
    return resolveProvider(explicitProviderKey && !String(model).includes('/') ? `${explicitProviderKey}/${model}` : model, agentConfig)
  }

  if (explicitProviderKey) {
    return resolveProvider(explicitProviderKey, agentConfig)
  }

  if (parentProvider && parentProviderKey) {
    return { provider: parentProvider, providerKey: parentProviderKey, model: parentModel }
  }

  const configured = findConfiguredProvider(agentConfig)
  return configured || { provider: PROVIDERS.anthropic, providerKey: 'anthropic', model: parentModel || PROVIDERS.anthropic.defaultModel }
}

function buildAgentSystemPrompt(agentDef, options = {}) {
  const parts = []
  const agentSpecificPrompt = agentDef.getSystemPrompt ? agentDef.getSystemPrompt() : ''
  const agentTools = options.tools || []

  const basePrompt = buildAgentPrompt(agentSpecificPrompt, agentTools, {
    cwd: options.cwd || process.cwd(),
    omitProjectInstructions: agentDef.omitProjectInstructions || false,
  })
  parts.push(basePrompt)

  if (agentDef.source !== 'built-in' && options.cwd) {
    const memoryPrompt = loadAgentMemoryPrompt(agentDef.agentType, options.cwd)
    if (memoryPrompt) parts.push(memoryPrompt)
  }

  return parts.join('\n\n')
}

function signalReason(signal) {
  return signal?.reason?.message || signal?.reason || 'aborted'
}

function copyList(value) {
  return Array.isArray(value) ? value.slice() : []
}

function explicitPermissionMode(agentDef) {
  return typeof agentDef?.permissionMode === 'string' ? agentDef.permissionMode : null
}

export function deriveAgentPermissionContext(agentDef = {}, parentPermissionCtx = null, cwd = process.cwd()) {
  const mode = explicitPermissionMode(agentDef) || parentPermissionCtx?.mode || 'auto'
  if (!parentPermissionCtx) return new PermissionContext(mode, { cwd })

  return new PermissionContext(mode, {
    ...(parentPermissionCtx.options || {}),
    cwd: parentPermissionCtx.cwd || cwd,
    allowedDirectories: copyList(parentPermissionCtx.allowedDirectories),
    allowRules: copyList(parentPermissionCtx.getAllowRules?.() || parentPermissionCtx.allowRules),
    denyRules: copyList(parentPermissionCtx.getDenyRules?.() || parentPermissionCtx.denyRules),
    askRules: copyList(parentPermissionCtx.getAskRules?.() || parentPermissionCtx.askRules),
    configRuleset: copyList(parentPermissionCtx.getConfigRuleset?.() || parentPermissionCtx.configRuleset),
  })
}

export async function* runAgent({
  prompt,
  agentDef,
  parentMessages = [],
  parentModel = 'claude-sonnet-4-20250514',
  cwd = process.cwd(),
  onProgress,
  maxTurns,
  provider,
  providerKey,
  config = {},
  signal,
  permissionCtx: parentPermissionCtx,
}) {
  const agentId = createAgentId()
  const agentMaxTurns = maxTurns || agentDef.maxTurns || 30

  if (signal?.aborted) {
    yield { type: 'aborted', data: { reason: signalReason(signal), agentId }, agentId }
    return
  }

  const runtime = resolveAgentRuntime({
    agentDef,
    parentModel,
    parentProvider: provider,
    parentProviderKey: providerKey,
    config,
  })
  const model = runtime.model
  const finalProvider = runtime.provider
  const finalProviderKey = runtime.providerKey

  const allTools = getAllTools()
  const workMode = getAgentWorkMode(agentDef)
  const modeTools = assembleToolPool({ baseTools: allTools, mode: workMode })
  const isCustom = agentDef.source !== 'built-in'
  const isAsync = agentDef.background === true
  const agentTools = resolveAgentTools(modeTools, agentDef, {
    isCustomAgent: isCustom,
    isAsync,
  })

  // BUGFIX: use the actually-resolved tool list, not an undefined variable.
  const systemPrompt = buildAgentSystemPrompt(agentDef, { cwd, agentId, tools: agentTools })

  const permissionCtx = deriveAgentPermissionContext(agentDef, parentPermissionCtx, cwd)

  const engine = new QueryEngine({
    tools: agentTools,
    cwd,
    model,
    providerKey: finalProviderKey,
    provider: finalProvider,
    runtimeConfig: config,
    workMode,
    permissionCtx,
    maxTurns: agentMaxTurns,
    overrideSystemPrompt: systemPrompt, // Layer 0: fully override the system prompt
  })

  // Pre-populate messages from parent context for non-one-shot agents
  const isOneShot = ONE_SHOT_BUILTIN_AGENT_TYPES.includes(agentDef.agentType)
  if (!isOneShot && parentMessages.length > 0) {
    for (const msg of parentMessages) {
      if (msg.role === 'assistant' && msg.content) {
        const filtered = Array.isArray(msg.content)
          ? msg.content.filter(block => {
              if (block.type === 'tool_use') return false
              if (block.type === 'tool_result') return false
              return true
            })
          : msg.content
        if (filtered.length > 0) {
          engine.messages.push({ ...msg, content: filtered })
        }
      } else {
        engine.messages.push(msg)
      }
    }
  }

  let totalText = ''
  let toolCalls = 0
  const onAbort = () => engine.abort(signalReason(signal))

  try {
    signal?.addEventListener?.('abort', onAbort, { once: true })
    if (signal?.aborted) {
      yield { type: 'aborted', data: { reason: signalReason(signal), agentId }, agentId }
      return
    }
    for await (const event of engine.submitMessage(prompt)) {
      switch (event.type) {
        case 'text_delta':
          totalText += event.data.text
          yield { type: 'text_delta', data: event.data, agentId }
          break
        case 'tool_use_start':
          toolCalls++
          yield { type: 'tool_use_start', data: event.data, agentId }
          break
        case 'tool_result':
          yield { type: 'tool_result', data: event.data, agentId }
          break
        case 'message_complete':
          yield { type: 'message_complete', data: event.data, agentId }
          break
        case 'usage':
          yield { type: 'usage', data: event.data, agentId }
          break
        case 'aborted':
          yield { type: 'aborted', data: { ...(event.data || {}), agentId }, agentId }
          return
      }
      if (onProgress) onProgress(event)
    }
  } catch (err) {
    yield {
      type: 'agent_error',
      data: { error: err.message, agentId },
      agentId,
    }
    return
  } finally {
    signal?.removeEventListener?.('abort', onAbort)
  }

  const stats = engine.getStats ? engine.getStats() : {}
  yield {
    type: 'agent_complete',
    data: {
      output: totalText || '(no output)',
      agentId,
      agentType: agentDef.agentType,
      toolCalls,
      turns: stats.turnCount || 0,
      tokens: (stats.totalInputTokens || 0) + (stats.totalOutputTokens || 0),
      model,
      providerKey: finalProviderKey,
      provider: finalProvider?.name,
    },
    agentId,
  }
}

export async function runAgentSync(params) {
  let output = ''
  let metadata = {}

  for await (const event of runAgent(params)) {
    if (event.type === 'text_delta') {
      output += event.data.text
    }
    if (event.type === 'agent_complete') {
      metadata = event.data
    }
    if (event.type === 'agent_error') {
      return { output: 'Agent error: ' + (event.data?.error || 'unknown error'), metadata: { isError: true }, isError: true }
    }
    if (event.type === 'aborted') {
      const reason = event.data?.reason || 'aborted'
      return { output: `Agent aborted: ${reason}`, metadata: { ...(event.data || {}), isError: true, aborted: true }, isError: true }
    }
  }

  return { output, metadata }
}

export { getBuiltInAgent }
