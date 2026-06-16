// ============================================================
// QueryEngine 鈥?鏌ヨ寮曟搸锛堝畬鏁寸増锛氶泦鎴愭垚鏈拷韪?+ 鑷姩鍘嬬缉锛?
//
// 鏁版嵁娴侊細
//   鐢ㄦ埛杈撳叆
//     鈫?
//   QueryEngine
//     鈹溾攢鈹€ buildEffectiveSystemPrompt() # 5 灞備紭鍏堢骇
//     鈹溾攢鈹€ getNormalizedMessages()      # 瑙勮寖鍖栨秷鎭?
//     鈹溾攢鈹€ tokenCountWithEstimation()   # 鏉冨▉ token 璁℃暟
//     鈹溾攢鈹€ shouldAutoCompact()          # 鑷姩鍘嬬缉鍒ゆ柇
//     鈹斺攢鈹€ submitMessage() 鈫?query()
//         鈫?
//     query.mjs
//         鈹溾攢鈹€ streamWithProvider()     # API 娴佸紡璋冪敤
//         鈹溾攢鈹€ 瑙ｆ瀽 text/tool_use/usage
//         鈹溾攢鈹€ recordUsage()            # 鎴愭湰杩借釜
//         鈹斺攢鈹€ 杩斿洖缁撴灉
//         鈫?
//     鏈?tool_use 鈫?runTools() 鈫?缁撴灉鍥炰紶 鈫?鍐嶆 query()
//     绾?text 鈫?瀹屾垚
// ============================================================

import { readFile, access } from 'fs/promises'
import { join } from 'path'
import { query } from './query.mjs'
import { estimateMessagesTokens, tokenCountWithEstimation, normalizeUsage, getTokenCountFromUsage } from './tokenCounter.mjs'
import { normalizeMessagesForAPI, toAPIMessage, createUserMessage, createAssistantMessage } from './messageUtils.mjs'
import { readChovyProjectInstructions, getGitStatus, getModelInfo } from '../system-prompt/builder.mjs'
import { runTools } from '../services/tool-orchestration.mjs'
import { PermissionContext } from '../services/permission.mjs'
import { recordUsage, recordAPIDuration, getCostSummary, formatCostSummary } from '../cost/costTracker.mjs'
import { shouldAutoCompact, calculateTokenWarningState, getAutoCompactThresholds, createAutoCompactState, resetCircuitBreaker, getCircuitBreakerStatus } from '../compact/autoCompact.mjs'
import { getContextWindowForModel } from '../compact/contextWindows.mjs'
import { compactConversation, partialCompact } from '../compact/compactEngine.mjs'
import { shouldPrecipitate, precipitateToMemory } from '../compact/hierarchicalCompact.mjs'
import { microCompact } from '../compact/microCompact.mjs'
import { snipCompact, shouldSnip } from '../compact/snipCompact.mjs'
import { capturePatternsFromWrite, buildPatternContext, patternRecallEnabled } from '../memory/PatternRecall.mjs'
import { getEventBus } from '../bus/index.mjs'
import { getGlobalState } from '../state/index.mjs'
import { getCommandHistory } from '../history/index.mjs'
import { deleteTurnFromMessages, recentTurnMessages } from './turns.mjs'

import { recallMemories, DEFAULT_RECALL_OPTIONS, shouldUseLlmRecall } from '../memory/MemoryRecall.mjs'
import { createLLMClient } from '../services/llmClient.mjs'
import { JudgeSystem } from '../goal/JudgeSystem.mjs'

// env flag 默认开启：未设置或非 '0'/'false' 时为 true。
// 用于 autoDream/autoDistill/recall 等自进化能力——默认开启、env 可关。
function envFlagDefaultOn(name) {
  const v = process.env[name]
  return v !== '0' && v !== 'false'
}

function messageText(message) {
  if (!message) return ''
  if (typeof message.content === 'string') return message.content
  if (!Array.isArray(message.content)) return ''
  return message.content
    .map(block => {
      if (!block) return ''
      if (block.type === 'text') return block.text || ''
      if (block.type === 'tool_use') return `[tool:${block.name}] ${JSON.stringify(block.input || {})}`
      if (block.type === 'tool_result') return `[tool_result] ${typeof block.content === 'string' ? block.content : JSON.stringify(block.content || '')}`
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function mergeContextBlocks(...blocks) {
  return blocks
    .map(b => String(b || '').trim())
    .filter(Boolean)
    .join('\n\n') || null
}

function memoryErrorData(source, cwd, err, extra = {}) {
  const cause = err && err.cause ? err.cause : null
  return {
    source,
    cwd,
    error: err && err.message ? err.message : String(err),
    path: (err && err.path) || (cause && cause.path) || undefined,
    code: (err && err.code) || (cause && cause.code) || undefined,
    ...extra,
  }
}

function goalJudgeErrorData(engine, err) {
  return {
    cwd: engine.cwd,
    sessionId: engine.sessionId,
    condition: engine._goalCondition,
    react: engine._goalReact || 0,
    maxReact: engine._goalMaxReact || 5,
    error: err && err.message ? err.message : String(err),
    code: err && err.code ? err.code : undefined,
  }
}

const AUTO_EVOLUTION_DEFAULT_MIN_INTERVAL_MS = 60 * 60 * 1000
const autoEvolutionRuns = new Map()

function autoEvolutionKey(kind, cwd) {
  return `${kind}:${cwd}`
}

function getAutoEvolutionRun(kind, cwd) {
  const key = autoEvolutionKey(kind, cwd)
  if (!autoEvolutionRuns.has(key)) {
    autoEvolutionRuns.set(key, { running: false, lastStartedAt: 0 })
  }
  return autoEvolutionRuns.get(key)
}

export function resetAutoEvolutionStateForTests() {
  autoEvolutionRuns.clear()
}

function renderCheckpoint(messages, stats = {}) {
  const recent = messages.slice(-10)
  const lastUser = [...messages].reverse().find(m => m.role === 'user' && messageText(m).trim())
  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant' && messageText(m).trim())
  const toolNames = recent
    .flatMap(m => Array.isArray(m.content) ? m.content : [])
    .filter(b => b && b.type === 'tool_use')
    .map(b => b.name)
  const currentWork = recent
    .map(m => `${m.role}: ${messageText(m).replace(/\s+/g, ' ').slice(0, 500)}`)
    .filter(line => line.length > 8)
    .join('\n')

  return {
    activeIntent: lastUser ? messageText(lastUser).slice(0, 1200) : '',
    currentWork: currentWork.slice(0, 4000),
    nextAction: lastAssistant ? 'Continue from the latest assistant/tool result and verify before finishing.' : '',
    liveResources: toolNames.length ? `Recent tools: ${[...new Set(toolNames)].join(', ')}` : '',
    openNotes: `turns=${stats.turnCount || 0}; compacted=${stats.compactCount || 0}`,
  }
}

export class QueryEngine {
  constructor(config) {
    this.tools = config.tools
    this.cwd = config.cwd || process.cwd()
    this.model = config.model
    this.providerKey = config.providerKey
    this.provider = config.provider
    this.runtimeConfig = config.runtimeConfig || config.config || {}
    this.workMode = config.workMode || config.mode || 'build'
    this.maxTokens = config.maxTokens || 8192
    this.maxTurns = config.maxTurns || 100
    this.permissionCtx = config.permissionCtx || new PermissionContext(
      config.permissionMode || this.runtimeConfig.permissionMode || 'default',
      {
        cwd: this.cwd,
        permission: config.permission || config.permissionConfig || this.runtimeConfig.permission,
        allowedDirectories: config.allowedDirectories || this.runtimeConfig.allowedDirectories || [],
      },
    )
    this.sessionId = config.sessionId || 'current'
    // 自进化默认开启（CHOVY_AUTO_DREAM/DISTILL=0 可显式关闭）。
    // 频率较低（dream 每 8 轮、distill 每 16 轮），失败不阻断主流程，
    // 实现"越用越智能"——把会话沉淀为可复用记忆/技能。
    this.autoDream = config.autoDream || {
      enabled: envFlagDefaultOn('CHOVY_AUTO_DREAM'),
      everyTurns: 8,
    }
    this.autoDistill = config.autoDistill || {
      enabled: envFlagDefaultOn('CHOVY_AUTO_DISTILL'),
      everyTurns: 16,
    }
    this._autoDreamRunning = false
    this._autoDistillRunning = false
    this._autoEvolutionManagers = config.autoEvolutionManagers || {}

    // 5 灞?prompt 鍙傛暟
    this.overrideSystemPrompt = config.overrideSystemPrompt  // Layer 0
    this.coordinatorPrompt = config.coordinatorPrompt        // Layer 1
    this.agentPrompt = config.agentPrompt                    // Layer 2
    this.customSystemPrompt = config.customSystemPrompt      // Layer 3
    this.appendSystemPrompt = config.appendSystemPrompt      // Layer 4 append
    this.scratchpadDir = config.scratchpadDir                // Scratchpad

    // 娑堟伅瀛樺偍
    this.messages = []
    this.compactSummary = null

    // 缂撳瓨
    this._systemPrompt = null
    this._gitStatus = null
    this._projectInstructions = null

    // P1.3 性能优化：记忆上下文 TTL 缓存（避免每轮重读 SQLite + MEMORY.md）。
    // _memoryContext 缓存 _memoryContextTtl 轮，到期或写入时失效。
    this._memoryContext = undefined
    this._memoryContextAge = 0
    this._memoryContextTtl = 5
    // P1.3：recall LRU 缓存。同一查询的 LLM 选择结果在 _recallCacheTtlMs 内复用，
    // 避免重复的 side-query（recall 是每轮最大 LLM 开销之一）。
    this._recallCache = new Map() // key → { value, expiresAt }
    this._recallCacheTtlMs = 120_000 // 2 分钟
    this._recallCacheMaxSize = 32
    // P1.3：LLM 客户端引擎级单例（此前每轮 new createLLMClient()）。
    this._recallLlm = null
    this._recallLlmInit = false

    // 统计
    this.stats = {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheCreationTokens: 0,
      totalCostUSD: 0,
      turnCount: 0,
    }

    // Auto compact 缁熻
    this._compactCount = 0
    this._lastUsage = null
    this._autoCompactState = config.autoCompactState || createAutoCompactState()

    // 鏅鸿兘涓婁笅鏂囬噸寤?
    this._autoCheckpoint = null
    this._contextRebuilder = null
    this._abortController = null

    // 鍏ㄥ眬绯荤粺闆嗘垚
    this.eventBus = getEventBus()
    this.globalState = getGlobalState()
    this.history = getCommandHistory()

    // 鍙戝竷寮曟搸鍚姩浜嬩欢
    this.eventBus.publish('engine:start', { cwd: this.cwd, model: this.model })
    this.globalState.set('engine.status', 'running')
    this.globalState.set('engine.cwd', this.cwd)
    this.globalState.set('engine.model', this.model)
  }

  // ================================================================
  // buildEffectiveSystemPrompt 鈥?5 灞備紭鍏堢骇
  // ================================================================

  async buildSystemPrompt() {
    // Load git status and project instructions once per engine lifecycle.
    if (this._gitStatus === null) {
      this._gitStatus = getGitStatus(this.cwd)
    }
    if (this._projectInstructions === null) {
      this._projectInstructions = await readChovyProjectInstructions(this.cwd)
    }

    // 鍔犺浇鎸佷箙鍖栬蹇?
    if (this._memoryContext === undefined) {
      this._memoryContext = null
      try {
        const { getMemoryManager } = await import('../memory/sharedManager.mjs')
        const baseDir = join(this.cwd, '.chovy', 'memory')
        const manager = getMemoryManager(baseDir)
        this._memoryContext = await manager.loadContext(this.cwd)
      } catch (err) {
        this.eventBus.publish('memory:context:error', memoryErrorData('persistent-memory', this.cwd, err))
      }
    }

    // 鍔犺浇妫€鏌ョ偣鍜岀瑪璁?
    if (this._sessionContext === undefined) {
      this._sessionContext = null
      try {
        const { CheckpointManager } = await import('../memory/CheckpointManager.mjs')
        const { NotesManager } = await import('../memory/NotesManager.mjs')
        const baseDir = join(this.cwd, '.chovy', 'memory')
        const checkpointMgr = new CheckpointManager(baseDir)
        const notesMgr = new NotesManager(baseDir)

        const checkpoint = await checkpointMgr.load(this.sessionId)
        const notes = await notesMgr.read(this.sessionId)

        if (checkpoint || notes) {
          const parts = []
          if (checkpoint) parts.push(`## Session Checkpoint\n\n${checkpoint}`)
          if (notes) parts.push(`## Session Notes\n\n${notes}`)
          this._sessionContext = parts.join('\n\n')
        }
      } catch (err) {
        this.eventBus.publish('memory:context:error', memoryErrorData('session-context', this.cwd, err, { sessionId: this.sessionId }))
      }
    }

    // 鍔犺浇鏅鸿兘涓婁笅鏂?
    if (this._smartContext === undefined) {
      this._smartContext = null
      try {
        const { ContextRebuilder } = await import('../context/ContextRebuilder.mjs')

        const baseDir = join(this.cwd, '.chovy', 'memory')
        this._contextRebuilder = new ContextRebuilder(baseDir, { cwd: this.cwd })

        // 鑾峰彇鏈€杩戞秷鎭敤浜庝笂涓嬫枃閲嶅缓
        const recentMessages = this.messages.slice(-5).map(m =>
          m.content?.[0]?.text || ''
        ).filter(Boolean)

        this._smartContext = await this._contextRebuilder.rebuild(
          this.sessionId,
          { contextWindow: this.provider?.contextWindow || 120000, maxOutputTokens: this.maxTokens },
          recentMessages
        )
      } catch (err) {
        this.eventBus.publish('memory:context:error', memoryErrorData('smart-context', this.cwd, err, { sessionId: this.sessionId }))
      }
    }

    // 构建Default Prompt 的富选项（git/instructions/memory 已在上面一次性预算）
    const defaultOptions = {
      cwd: this.cwd,
      appendPrompt: this.appendSystemPrompt,
      gitStatus: this._gitStatus,
      projectInstructions: this._projectInstructions,
      modelInfo: getModelInfo(this.model),
      scratchpadDir: this.scratchpadDir,
      memoryContext: this._memoryContext,
      sessionContext: mergeContextBlocks(this._sessionContext, this._smartContext ? `## Rebuilt Context\n\n${this._smartContext}` : ''),
    }

    // 5 层优先级级联：统一委托给 buildEffectiveSystemPrompt()。
    // P1.2：此前 engine 内联重写了 override→coordinator→agent→custom+default 的
    // 分支判断，与 builder.mjs 的规范实现重复，导致 builder 测试覆盖不到生产路径。
    // 现在富选项（gitStatus/projectInstructions/memoryContext 等）透传进 builder，
    // 单一真相源。
    const { buildEffectiveSystemPrompt } = await import('../system-prompt/builder.mjs')
    let prompt = buildEffectiveSystemPrompt({
      tools: this.tools,
      cwd: this.cwd,
      overrideSystemPrompt: this.overrideSystemPrompt,
      coordinatorPrompt: this.coordinatorPrompt,
      agentPrompt: this.agentPrompt,
      customSystemPrompt: this.customSystemPrompt,
      appendSystemPrompt: this.appendSystemPrompt,
      ...defaultOptions,
    })

    if (this.workMode && this.workMode !== 'build') {
      const modeText = this.workMode === 'plan'
        ? 'Current work mode: plan. Analyze, inspect, and propose. Do not implement project changes.'
        : this.workMode === 'compose'
          ? 'Current work mode: compose. Use design-first workflow thinking: clarify intent, plan, execute, and verify.'
          : `Current work mode: ${this.workMode}. Follow that mode's tool and workflow constraints.`
      prompt = prompt + '\n\n## Work Mode\n\n' + modeText
    }

    // 鈹€鈹€ Per-turn memory recall (cross-session, near-infinite context) 鈹€鈹€
    if (process.env.CHOVY_DISABLE_RECALL !== '1') {
      try {
        const lastUser = (this.messages || []).slice().reverse().find(m => m && m.role === 'user')
        const userText = lastUser && lastUser.content
          ? (Array.isArray(lastUser.content)
              ? lastUser.content.map(b => (b && b.text) ? b.text : '').join(' ')
              : (typeof lastUser.content === 'string' ? lastUser.content : ''))
          : ''
        if (userText && userText.length >= 4) {
          const memDir = join(this.cwd, '.chovy', 'memory')
          // P1.3：LLM 客户端引擎级单例（此前每轮 new createLLMClient()）。
          const llm = this._getRecallLlm()
          // C6：召回 LLM 开关与预算集中化（DEFAULT_RECALL_OPTIONS / shouldUseLlmRecall），
          // 与 REPL/Tool 入口保持一致。CHOVY_RECALL_LLM=0 可关。
          const useLlm = shouldUseLlmRecall(llm)
          // P1.3：recall LRU 缓存。相似/重复查询在 TTL 内复用 LLM 选择结果，
          // 跳过 side-query（recall 是每轮最大 LLM 开销之一）。
          const querySlice = userText.slice(0, 800)
          let matches = await this._recallCacheGet(querySlice, memDir)
          if (matches === undefined) {
            matches = await recallMemories(querySlice, memDir, {
              llmClient: useLlm ? llm : null,
              limit: DEFAULT_RECALL_OPTIONS.limit,
              maxBytes: DEFAULT_RECALL_OPTIONS.maxBytes,
            })
            await this._recallCacheSet(querySlice, memDir, matches)
          }
          if (matches.length) {
            // 带溯源信息：标注来源文件、类型(source type)与访问时间，让模型知道记忆出处
            const accessedAt = new Date().toISOString()
            const block = matches.map(m => {
              const src = m.header?.filename || m.header?.filePath || 'memory'
              const sourceType = m.header?.source || m.header?.type || 'memory'
              return `--- recalled: ${src} (source=${sourceType}, accessed ${accessedAt}) ---\n${m.content.trim()}`
            }).join('\n\n')
            prompt = prompt + '\n\n## Recalled memory (cross-session, source-tagged)\n\n' + block
          }
        }
      } catch (err) {
        this.eventBus.publish('memory:recall:error', memoryErrorData('selective-recall', this.cwd, err))
      }
    }

    // 创新功能：跨会话代码模式自动复用。
    // 把与当前用户任务相关的"已验证代码模式"注入 system prompt，让 LLM 复用项目既有约定。
    // 独立提取用户文本（不依赖上面 recall 块内的局部变量，避免作用域问题）。
    const lastUserForPattern = (this.messages || []).slice().reverse().find(m => m && m.role === 'user')
    const patternUserText = lastUserForPattern && lastUserForPattern.content
      ? (Array.isArray(lastUserForPattern.content)
          ? lastUserForPattern.content.map(b => (b && b.text) ? b.text : '').join(' ')
          : (typeof lastUserForPattern.content === 'string' ? lastUserForPattern.content : ''))
      : ''
    if (patternUserText && patternUserText.length >= 4) {
      try {
        const patternBlock = await buildPatternContext(patternUserText.slice(0, 300), this.cwd, { limit: 3 })
        if (patternBlock) prompt = prompt + '\n\n' + patternBlock
      } catch (err) {
        this.eventBus.publish('memory:recall:error', memoryErrorData('pattern-recall', this.cwd, err))
      }
    }

    this._systemPrompt = prompt
    return prompt
  }

  // ================================================================
  // getNormalizedMessages 鈥?瑙勮寖鍖栨秷鎭?+ compact 鎽樿
  // ================================================================

  getNormalizedMessages() {
    const raw = this.compactSummary
      ? [
          createUserMessage(`[Previous conversation summary]\n${this.compactSummary}`),
          ...this.messages,
        ]
      : [...this.messages]

    return normalizeMessagesForAPI(raw)
  }

  // ================================================================
  // submitMessage 鈥?涓诲叆鍙ｏ紙闆嗘垚鎴愭湰杩借釜 + 鑷姩鍘嬬缉锛?
  // ================================================================

  async *submitMessage(userInput) {
    this._abortController = new AbortController()
    try {
      this.messages.push(createUserMessage(userInput))
      yield { type: 'user_message', data: { text: userInput } }

    const systemPrompt = await this.buildSystemPrompt()
    let turnCount = 0

    while (turnCount < this.maxTurns) {
      turnCount++

      const messages = this.getNormalizedMessages()

      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // 鏉冨▉ token 璁℃暟
      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      const currentTokens = tokenCountWithEstimation(messages)
      yield { type: 'token_estimate', data: { tokens: currentTokens } }

      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // Token 璀﹀憡鐘舵€?
      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      const warningState = calculateTokenWarningState(currentTokens, this.model)
      if (warningState.level !== 'normal') {
        yield { type: 'token_warning', data: warningState }
      }

      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // 闃绘柇妫€鏌?鈥?涓婁笅鏂囧凡婊★紝鏃犳硶缁х画
      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      if (warningState.level === 'blocking') {
        yield { type: 'context_blocked', data: {
          message: 'Context window is full. Run /compact before continuing.',
          tokens: currentTokens,
          percent: warningState.percent,
        }}
        return
      }

      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // Auto Compact 妫€鏌?
      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      const compactCheck = shouldAutoCompact(currentTokens, this.model, { state: this._autoCompactState })
      if (compactCheck.shouldCompact) {
        yield { type: 'compact_start', data: {
          reason: compactCheck.reason,
          tokens: currentTokens,
          percent: compactCheck.percent,
        }}

        const success = await this._autoCompact(messages, { signal: this._abortController.signal })

        if (success) {
          this._compactCount++
          yield { type: 'compact_end', data: {
            compactCount: this._compactCount,
            freed: currentTokens - tokenCountWithEstimation(this.getNormalizedMessages()),
          }}
        } else {
          // Q1 修复：压缩失败（含空摘要）时，若熔断器已禁用则退出主循环，
          // 避免空摘要/持续失败导致无限 continue 烧 API。
          const breaker = getCircuitBreakerStatus(this._autoCompactState)
          yield { type: 'compact_failed', data: { reason: breaker.disabled ? 'circuit_breaker' : 'failed' } }
          if (breaker.disabled) {
            // 熔断：token 仍超阈值但无法压缩，停止本轮避免死循环。
            return
          }
        }
        continue
      }

      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // API 璋冪敤
      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      const apiStartTime = Date.now()

      const result = yield* query({
        messages,
        systemPrompt,
        tools: this.tools,
        providerKey: this.providerKey,
        model: this.model,
        maxTokens: this.maxTokens,
        provider: this.provider,
        signal: this._abortController.signal,
      })

      const apiDuration = Date.now() - apiStartTime
      recordAPIDuration(apiDuration)

      if (result.aborted || this._abortController.signal.aborted) {
        yield { type: 'aborted', data: { reason: this._abortController.signal.reason?.message || 'aborted' } }
        return
      }

      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // 鎴愭湰杩借釜
      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      if (result.usage) {
        const usage = normalizeUsage(result.usage)

        // 鏇存柊寮曟搸缁熻
        this.stats.totalInputTokens += usage.inputTokens
        this.stats.totalOutputTokens += usage.outputTokens
        this.stats.totalCacheReadTokens += usage.cacheReadInputTokens
        this.stats.totalCacheCreationTokens += usage.cacheCreationInputTokens

        // 鍏ㄥ眬鎴愭湰杩借釜
        const cost = recordUsage(this.model, usage)
        this.stats.totalCostUSD += cost

        // 淇濆瓨 usage 鍒版秷鎭紙鐢ㄤ簬鏉冨▉ token 璁℃暟锛?
        this._lastUsage = usage

        // 鍙戝嚭 usage 浜嬩欢
        yield { type: 'usage', data: {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadInputTokens,
          cacheCreationTokens: usage.cacheCreationInputTokens,
          costUSD: cost,
          totalCostUSD: this.stats.totalCostUSD,
          totalTokens: getTokenCountFromUsage(usage),
        }}
      }

      this.stats.turnCount++

      // 绾枃鏈?鈫?瀹屾垚
      if (result.toolUseBlocks.length === 0) {
        if (result.assistantMessage) {
          // 闄勫甫 usage 淇℃伅
          result.assistantMessage._usage = this._lastUsage
          this.messages.push(result.assistantMessage)
        }
        // 鈹€鈹€ Goal hook: continue if user-provided stop condition is unmet 鈹€鈹€
        if (this._goalCondition && this._goalReact < (this._goalMaxReact || 5)) {
          this._goalReact = (this._goalReact || 0) + 1
          let verdict = null
          try {
            const judge = this._goalJudge || (this._goalJudge = new JudgeSystem(createLLMClient()))
            verdict = await judge.evaluate({
              condition: this._goalCondition,
              transcript: (this.messages || []).slice(-12).map(m => ({
                role: m.role,
                content: Array.isArray(m.content) ? m.content.map(b => b.text || '').join(' ') : (m.content || '')
              })),
            })
          } catch (err) {
            this.eventBus.publish('goal:judge:error', goalJudgeErrorData(this, err))
          }
          if (verdict && verdict.ok === false && !verdict.impossible) {
            const reason = verdict.reason || 'condition not yet satisfied'
            this.messages.push(createUserMessage('[goal-hook] Goal not yet satisfied: ' + reason + '. Continue working.'))
            yield { type: 'goal_continue', data: { reason } }
            continue
          }
        }
        await this._afterTurnMaintenance(result.stopReason || 'stop')
        yield { type: 'turn_complete', data: { reason: result.stopReason } }
        return
      }

      // 鏈?tool_use 鈫?鎵ц
      if (result.assistantMessage) {
        result.assistantMessage._usage = this._lastUsage
        this.messages.push(result.assistantMessage)
      }
      yield { type: 'tools_start', data: { count: result.toolUseBlocks.length } }

      const context = {
        cwd: this.cwd,
        signal: this._abortController.signal,
        model: this.model,
        providerKey: this.providerKey,
        provider: this.provider,
        messages: this.messages,
        sessionId: this.sessionId,
        runtimeConfig: this.runtimeConfig,
        permissionCtx: this.permissionCtx,
      }

      if (this._abortController.signal.aborted) {
        yield { type: 'aborted', data: { reason: this._abortController.signal.reason?.message || 'aborted' } }
        return
      }
      for await (const event of runTools(result.toolUseBlocks, this.tools, context, this.permissionCtx)) {
        if (event.type === 'aborted') {
          yield event
          return
        }
        if (event.type === 'tool_result') {
          this.messages.push(event.data.message)
          yield { type: 'tool_result', data: { id: event.data.block.id, name: event.data.block.name, input: event.data.block.input, result: event.data.message } }
          // 创新功能：跨会话代码模式自动复用。
          // 成功的文件写入后，异步抽取可复用代码模式存入记忆（不阻塞主循环），
          // 后续会话经 PatternRecallTool / buildPatternContext 召回建议给 LLM。
          this._maybeCapturePattern(event.data.block.name, event.data.block.input)
        }
      }

      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // 閮ㄥ垎鍘嬬缉 鈥?宸ュ叿缁撴灉杩囧ぇ鏃舵埅鏂?
      // 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
      // 部分压缩 — 工具结果过大时截断
      // P1.3：此前每个工具批后无条件跑 partialCompact（O(messages) 遍历），
      // 短会话也照跑。现在仅在历史估计 token 超阈值时才执行，跳过短会话的无谓遍历。
      if (tokenCountWithEstimation(this.messages) > 6000) {
        this.messages = partialCompact(this.messages, 10_000)
      }

      // P2.3 多级压缩 — microCompact：按工具类型裁剪旧 tool_result 为摘要。
      // 与 partialCompact 协同：partialCompact 按大小截断（保留前 N tokens），
      // microCompact 按工具类型 + 年龄裁剪（Read/Bash/Grep 旧结果压成一行摘要）。
      // 仅在历史较长（>30 条消息≈15 轮）时触发，避免短会话开销。
      if (this.messages.length > 30) {
        const mc = microCompact(this.messages)
        if (mc.compacted > 0) {
          this.messages = mc.messages
          this.eventBus.publish('compact:micro', {
            cwd: this.cwd, sessionId: this.sessionId,
            compacted: mc.compacted, savedTokens: mc.savedTokens,
          })
        }
      }

      // P2.3 多级压缩 — snipCompact：超长会话中段裁剪。
      // 仅在会话极长（≥80 轮）时触发，保留首尾 + 中段摘要锚点。
      if (shouldSnip(this.messages)) {
        const sc = snipCompact(this.messages)
        if (sc.snipped) {
          this.messages = sc.messages
          this.eventBus.publish('compact:snip', {
            cwd: this.cwd, sessionId: this.sessionId,
            removedTurns: sc.removedTurns, savedTokens: sc.savedTokens,
          })
        }
      }

      await this._afterTurnMaintenance('tool_use')
      yield { type: 'turn_complete', data: { reason: 'tool_use' } }
    }

    yield { type: 'max_turns_reached', data: { maxTurns: this.maxTurns } }
    } finally {
      this._abortController = null
    }
  }

  // ================================================================
  // Auto Compact 鈥?浣跨敤鍘嬬缉寮曟搸
  // ================================================================

  async _autoCompact(messages, options = {}) {
    try {
      const keepTurns = options.keepTurns || 12
      // 浣跨敤鍘嬬缉寮曟搸
      const summarizeFn = async (prompt) => {
        let summary = ''
        for await (const ev of query({
          messages: [{ role: 'user', content: prompt }],
          systemPrompt: 'You are a conversation summarizer. Be concise. Preserve key context, decisions, code changes, and file paths.',
          tools: [],
          providerKey: this.providerKey,
          model: this.model,
          maxTokens: 4096,
          provider: this.provider,
          signal: options.signal,
        })) {
          if (ev.type === 'text_delta') summary += ev.data.text
        }
        return summary
      }

      const result = await compactConversation(messages, summarizeFn, { keepTurns, autoCompactState: this._autoCompactState })

      // Q1 修复：compactConversation 现在统一记录熔断状态——
      // 抛错记 failure、空摘要记 failure（error:'empty_summary'）、有摘要记 success。
      // 此处仅按结果决定是否应用压缩，不再重复计数（避免 success/failure 互相抵消导致熔断器永不跳闸）。
      if (result.error || !String(result.summary || '').trim()) return false

      this.compactSummary = this.compactSummary
        ? `${this.compactSummary}\n\n${result.summary}`
        : result.summary

      // 分层沉淀：累积摘要过长时，提炼成结构化事实写入 MEMORY.md，
      // 并把 compactSummary 瘦身到最近连续性部分，实现"无限上下文承载"。
      try {
        if (shouldPrecipitate(this.compactSummary)) {
          let precipLlm = null
          try { precipLlm = createLLMClient() } catch {}
          // P1.7 Bug#10 修复：此前 `if (precipLlm)` 门控导致无 LLM 时整个
          // precipitate 块被跳过，compactSummary 无界增长，模块内的确定性兜底
          // (hierarchicalCompact.deterministicDistill) 永远不可达。现在始终调用
          // precipitateToMemory（llm 可为 null），让模块自行在无 LLM 时走兜底。
          const precip = await precipitateToMemory({
            compactSummary: this.compactSummary,
            memDir: join(this.cwd, '.chovy', 'memory'),
            llm: precipLlm,
            projectName: this.cwd,
            signal: options.signal,
          })
          if (precip.precipitated) {
            this.compactSummary = precip.newSummary
            this.invalidateMemoryContext()
            this.eventBus.publish('compact:precipitated', {
              cwd: this.cwd,
              sessionId: this.sessionId,
              added: precip.added,
              deterministic: precip.deterministic === true,
            })
          } else if (precip.error) {
            this.eventBus.publish('compact:precipitate:skipped', {
              cwd: this.cwd,
              sessionId: this.sessionId,
              reason: precip.error,
            })
          }
        }
      } catch (err) {
        // 沉淀失败不影响 compact 主流程（已成功压缩）
        this.eventBus.publish('compact:precipitate:error', {
          cwd: this.cwd,
          sessionId: this.sessionId,
          message: err?.message || String(err),
        })
      }

      // compactSummary owns the summary; runtime messages keep only real recent turns.
      this.messages = recentTurnMessages(this.messages, keepTurns)
      return true
    } catch (err) {
      // P0 fix: previously a bare `catch {}` swallowed compaction errors
      // silently, hiding root causes (provider failures, summarize timeouts).
      // Publish the failure on the bus so callers/observers can react and
      // the error is diagnosable. Auto-compact is best-effort: we still
      // return false so the engine continues with the un-compacted context.
      this.eventBus?.publish?.('compact:failed', {
        cwd: this.cwd,
        sessionId: this.sessionId,
        message: err?.message || String(err),
        code: err?.code,
        name: err?.name,
      })
      return false
    }
  }

  async _afterTurnMaintenance(reason = 'turn') {
    await this._saveCheckpoint(reason)
    // P1.3 性能优化：_memoryContext（读 SQLite 记忆 + MEMORY.md）此前每轮重算，
    // 是主要延迟来源（import + SQLite 查询）。记忆只在写入时变化：
    //   - precipitate/dream/distill 成功回调已显式失效（681/845 行）
    //   - MemoryWrite/PatternRecall 工具执行会写记忆
    // 策略：_memoryContext 缓存 _memoryContextTtl 轮（默认 5），到期或显式失效才重读。
    // 这样常规对话轮次跳过 SQLite 读取，写入路径通过到期或显式失效保证最终一致。
    this._memoryContextAge = (this._memoryContextAge || 0) + 1
    if (this._memoryContextAge > (this._memoryContextTtl || 5)) {
      this._memoryContext = undefined
      this._memoryContextAge = 0
    }
    // _sessionContext/_smartContext 依赖 checkpoint（每轮由 _saveCheckpoint 更新），仍每轮失效。
    this._sessionContext = undefined
    this._smartContext = undefined
    this._systemPrompt = null
    this._maybeTriggerSelfEvolution(reason)
  }

  /** 显式失效记忆上下文缓存（MemoryWrite/dream/distill 等写入后调用） */
  invalidateMemoryContext() {
    this._memoryContext = undefined
    this._memoryContextAge = 0
  }

  /**
   * P1.3：获取引擎级单例 recall LLM 客户端（此前每轮 new createLLMClient()）。
   * 失败时返回 null，标记已初始化避免重复尝试。
   */
  _getRecallLlm() {
    if (this._recallLlmInit) return this._recallLlm
    this._recallLlmInit = true
    try { this._recallLlm = createLLMClient() } catch { this._recallLlm = null }
    return this._recallLlm
  }

  /**
   * P1.3：recall LRU 缓存查询。命中且未过期则返回缓存值，否则返回 undefined。
   * 缓存键用查询文本哈希 + 内存目录最近文件数（manifest 版本），保证内存变化时缓存失效。
   */
  async _recallCacheGet(query, memDir) {
    const key = await this._recallCacheKey(query, memDir)
    const entry = this._recallCache.get(key)
    if (!entry) return undefined
    if (Date.now() > entry.expiresAt) {
      this._recallCache.delete(key)
      return undefined
    }
    // LRU：命中时挪到最新（先删再插，保持插入顺序 = 最近使用在后）
    this._recallCache.delete(key)
    this._recallCache.set(key, entry)
    return entry.value
  }

  async _recallCacheSet(query, memDir, value) {
    const key = await this._recallCacheKey(query, memDir)
    // 容量淘汰：超出上限删最旧（Map 迭代顺序 = 插入顺序）
    while (this._recallCache.size >= this._recallCacheMaxSize) {
      const oldest = this._recallCache.keys().next().value
      if (oldest === undefined) break
      this._recallCache.delete(oldest)
    }
    this._recallCache.set(key, { value, expiresAt: Date.now() + this._recallCacheTtlMs })
  }

  async _recallCacheKey(query, memDir) {
    // 简单哈希（djb2）：避免引入 crypto 增量。query + memDir + manifest 版本号。
    let manifestVersion = 0
    try {
      const { readdirSync } = await import('fs')
      const files = readdirSync(memDir).filter(f => f.endsWith('.md'))
      manifestVersion = files.length
    } catch { /* 目录不存在时版本 0 */ }
    const raw = `${query}::${memDir}::${manifestVersion}`
    let h = 5381
    for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) | 0
    return `recall:${h >>> 0}`
  }

  /**
   * 创新功能：跨会话代码模式自动复用。
   * 成功的文件写入后，异步抽取可复用代码模式存入记忆。不阻塞主循环、不抛错。
   */
  _maybeCapturePattern(toolName, input) {
    if (!patternRecallEnabled()) return
    if (!input || typeof input !== 'object') return
    let content = null
    let filePath = input.file_path || input.path || input.notebook_path || ''
    if (toolName === 'FileWrite' || toolName === 'NoteWrite') {
      content = input.content
    } else if (toolName === 'FileEdit' || toolName === 'NotebookEdit') {
      content = input.new_string
    } else {
      return
    }
    if (!content || String(content).trim().length < 50) return
    // fire-and-forget；失败仅发事件，不影响主循环。
    capturePatternsFromWrite(content, filePath, this.cwd).then(n => {
      if (n > 0) {
        this.eventBus.publish('pattern:captured', { cwd: this.cwd, sessionId: this.sessionId, count: n, filePath })
      }
    }).catch(() => {})
  }

  async _saveCheckpoint(reason = 'turn') {
    try {
      const { CheckpointManager } = await import('../memory/CheckpointManager.mjs')
      const { AutoCheckpoint } = await import('../context/AutoCheckpoint.mjs')
      const baseDir = join(this.cwd, '.chovy', 'memory')

      // 懒构造 AutoCheckpoint：按"每 N 轮或压力≥阈值"决策，避免每轮无条件写。
      // 之前 _saveCheckpoint 每轮都写，AutoCheckpoint 是死代码。此处接入。
      // CHOVY_CHECKPOINT_EVERY=1 可还原为每轮写（向后兼容）。
      if (!this._autoCheckpoint || this._autoCheckpoint._baseDir !== baseDir) {
        const checkpointMgr = new CheckpointManager(baseDir)
        const every = Math.max(1, Number(process.env.CHOVY_CHECKPOINT_EVERY) || 5)
        this._autoCheckpoint = new AutoCheckpoint(checkpointMgr, every, { pressureThreshold: 0.8 })
        this._autoCheckpoint._baseDir = baseDir
      }

      // 压缩前/强制场景总是 checkpoint；否则按间隔/压力决策。
      const force = reason === 'compact' || reason === 'beforeCompaction'
      const tokenUsage = this.getTokenUsage()
      const should = await this._autoCheckpoint.shouldCheckpoint({
        force,
        tokenUsage,
      })
      if (!should) {
        return false
      }

      await this._autoCheckpoint.save(this.sessionId, renderCheckpoint(this.messages, {
        turnCount: this.stats.turnCount,
        compactCount: this._compactCount,
        reason,
      }))
      this._sessionContext = undefined
      this._smartContext = undefined
      this.eventBus.publish('checkpoint:saved', { cwd: this.cwd, sessionId: this.sessionId, reason })
      return true
    } catch (err) {
      this.eventBus.publish('checkpoint:error', { cwd: this.cwd, sessionId: this.sessionId, error: err.message })
      return false
    }
  }

  _maybeTriggerSelfEvolution(reason = 'turn') {
    const turn = this.stats.turnCount || 0
    const trigger = (kind, cfg, runningKey, eventName, importPath, className) => {
      const every = Number(cfg?.everyTurns || 0)
      if (!cfg?.enabled || !every || turn === 0 || turn % every !== 0) return false
      if (this[runningKey]) {
        this.eventBus.publish(`${eventName}:skip`, { cwd: this.cwd, sessionId: this.sessionId, turn, reason, skipReason: 'engine-running' })
        return false
      }

      const shared = getAutoEvolutionRun(kind, this.cwd)
      if (shared.running) {
        this.eventBus.publish(`${eventName}:skip`, { cwd: this.cwd, sessionId: this.sessionId, turn, reason, skipReason: 'already-running' })
        return false
      }

      const minIntervalMs = Number(cfg?.minIntervalMs ?? AUTO_EVOLUTION_DEFAULT_MIN_INTERVAL_MS)
      const now = Date.now()
      if (minIntervalMs > 0 && shared.lastStartedAt && now - shared.lastStartedAt < minIntervalMs) {
        this.eventBus.publish(`${eventName}:skip`, {
          cwd: this.cwd,
          sessionId: this.sessionId,
          turn,
          reason,
          skipReason: 'throttled',
          nextEligibleAt: shared.lastStartedAt + minIntervalMs,
        })
        return false
      }

      this[runningKey] = true
      shared.running = true
      shared.lastStartedAt = now
      this.eventBus.publish(`${eventName}:start`, { cwd: this.cwd, sessionId: this.sessionId, turn, reason })
      const managerFactory = this._autoEvolutionManagers[kind]
      const loadManager = managerFactory
        ? Promise.resolve(managerFactory())
        : import(importPath).then(mod => new mod[className]())
      void loadManager
        .then(async mgr => {
          try {
            const result = await mgr.run(this.cwd)
            // D3：distill 成功后也需失效缓存——此前仅 dream 失效。
            // distill 写入新 SKILL.md，若不刷技能注册表，下一轮不可见。
            if (result?.success && (kind === 'dream' || kind === 'distill')) {
              this.invalidateMemoryContext()
              this._smartContext = undefined
              this._systemPrompt = null
              // D3：distill 产出技能，置脏技能缓存标记，下次重载。
              if (kind === 'distill') {
                this._skillsCacheStale = true
              }
              this.eventBus.publish('memory:context:invalidated', { cwd: this.cwd, sessionId: this.sessionId, reason: `${eventName}:end` })
            }
            this.eventBus.publish(`${eventName}:end`, { cwd: this.cwd, sessionId: this.sessionId, turn, result })
          } finally {
            try { mgr.close?.() } catch {}
          }
        })
        .catch(err => {
          this.eventBus.publish(`${eventName}:error`, { cwd: this.cwd, sessionId: this.sessionId, turn, error: err.message })
        })
        .finally(() => {
          this[runningKey] = false
          shared.running = false
        })
      return true
    }

    return {
      dream: trigger('dream', this.autoDream, '_autoDreamRunning', 'dream:auto', '../dream/DreamManager.mjs', 'DreamManager'),
      distill: trigger('distill', this.autoDistill, '_autoDistillRunning', 'distill:auto', '../distill/DistillManager.mjs', 'DistillManager'),
    }
  }

  // ================================================================
  // 鍏叡 API
  // ================================================================

  getMessages() {
    return this.compactSummary
      ? [createUserMessage(`[Summary]\n${this.compactSummary}`), ...this.messages]
      : [...this.messages]
  }

  // Goal hook integration
  setGoal(condition, { maxReact = 5 } = {}) {
    this._goalCondition = condition
    this._goalReact = 0
    this._goalMaxReact = maxReact
  }
  clearGoal() { this._goalCondition = null; this._goalReact = 0 }
  getGoal() { return this._goalCondition ? { condition: this._goalCondition, react: this._goalReact || 0 } : null }

  getStats() { return { ...this.stats } }

  getTokenUsage() {
    const used = tokenCountWithEstimation(this.getMessages())
    const limit = getContextWindowForModel(this.model)
    return { used, limit, percent: Math.round(used / limit * 100) }
  }

  getContextStatus() {
    const used = tokenCountWithEstimation(this.getMessages())
    const thresholds = getAutoCompactThresholds(this.model)
    const warning = calculateTokenWarningState(used, this.model)

    return {
      used,
      ...thresholds,
      ...warning,
      compactCount: this._compactCount,
    }
  }

  getCostReport() {
    return {
      engine: { ...this.stats },
      global: getCostSummary(),
      formatted: formatCostSummary(),
    }
  }

  clear() {
    this.messages = []
    this.compactSummary = null
    this._systemPrompt = null
    this._gitStatus = null
    this._projectInstructions = null
    this._memoryContext = undefined
    this._sessionContext = undefined
    this._smartContext = undefined
    this._autoCheckpoint = null
    this._contextRebuilder = null
    this.stats = {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheCreationTokens: 0,
      totalCostUSD: 0,
      turnCount: 0,
    }
    this._compactCount = 0
    this._lastUsage = null
    // Q2 修复：清空会话时复位自动压缩熔断器，避免一次抖动永久禁用压缩。
    resetCircuitBreaker(this._autoCompactState)
  }

  /**
   * 鍏抽棴寮曟搸锛屾竻鐞嗚祫婧?
   */
  async close() {
    this.eventBus.publish('engine:stop', { cwd: this.cwd })
    this.globalState.set('engine.status', 'stopped')

    try {
      const { closeMemoryManager } = await import('../memory/sharedManager.mjs')
      closeMemoryManager(join(this.cwd, '.chovy', 'memory'))
    } catch (err) {
      this.eventBus.publish('memory:context:error', memoryErrorData('persistent-memory-close', this.cwd, err))
    }

    // 淇濆瓨鍛戒护鍘嗗彶
    if (this.stats.turnCount > 0) {
      try {
        await this.history.add({
          type: 'query',
          cwd: this.cwd,
          model: this.model,
          turns: this.stats.turnCount,
          tokens: this.stats.totalInputTokens + this.stats.totalOutputTokens,
          cost: this.stats.totalCostUSD,
        })
      } catch (err) {
        this.eventBus.publish('history:error', {
          cwd: this.cwd,
          sessionId: this.sessionId,
          error: err?.message || String(err),
          path: err?.path,
          code: err?.code,
        })
      }
    }
  }

  deleteTurn(turnNumber) {
    return deleteTurnFromMessages(this.messages, turnNumber)
  }

  abort(reason = 'user_abort') {
    if (this._abortController && !this._abortController.signal.aborted) {
      this._abortController.abort(new Error(reason))
      return true
    }
    return false
  }
}
