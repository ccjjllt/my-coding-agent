// ============================================================
// QueryEngine — 查询引擎（完整版：集成成本追踪 + 自动压缩）
//
// 数据流：
//   用户输入
//     ↓
//   QueryEngine
//     ├── buildEffectiveSystemPrompt() # 5 层优先级
//     ├── getNormalizedMessages()      # 规范化消息
//     ├── tokenCountWithEstimation()   # 权威 token 计数
//     ├── shouldAutoCompact()          # 自动压缩判断
//     └── submitMessage() → query()
//         ↓
//     query.mjs
//         ├── streamWithProvider()     # API 流式调用
//         ├── 解析 text/tool_use/usage
//         ├── recordUsage()            # 成本追踪
//         └── 返回结果
//         ↓
//     有 tool_use → runTools() → 结果回传 → 再次 query()
//     纯 text → 完成
// ============================================================

import { readFile, access } from 'fs/promises'
import { join } from 'path'
import { query } from './query.mjs'
import { estimateMessagesTokens, tokenCountWithEstimation, normalizeUsage, getTokenCountFromUsage } from './tokenCounter.mjs'
import { normalizeMessagesForAPI, toAPIMessage, createUserMessage, createAssistantMessage } from './messageUtils.mjs'
import { readClaudeMd, getGitStatus, getModelInfo } from '../system-prompt/builder.mjs'
import { runTools } from '../services/tool-orchestration.mjs'
import { PermissionContext } from '../services/permission.mjs'
import { recordUsage, recordAPIDuration, getCostSummary, formatCostSummary } from '../cost/costTracker.mjs'
import { shouldAutoCompact, calculateTokenWarningState, getAutoCompactThresholds, createAutoCompactState } from '../compact/autoCompact.mjs'
import { getContextWindowForModel } from '../compact/contextWindows.mjs'
import { compactConversation, partialCompact } from '../compact/compactEngine.mjs'
import { getEventBus } from '../bus/index.mjs'
import { getGlobalState } from '../state/index.mjs'
import { getCommandHistory } from '../history/index.mjs'
import { deleteTurnFromMessages, recentTurnMessages } from './turns.mjs'

import { recallMemories } from '../memory/MemoryRecall.mjs'
import { createLLMClient } from '../services/llmClient.mjs'
import { GoalManager } from '../goal/GoalManager.mjs'
import { JudgeSystem } from '../goal/JudgeSystem.mjs'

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
    this.permissionCtx = config.permissionCtx || new PermissionContext('default')
    this.sessionId = config.sessionId || 'current'
    this.autoDream = config.autoDream || { enabled: process.env.CHOVY_AUTO_DREAM === '1', everyTurns: 8 }
    this.autoDistill = config.autoDistill || { enabled: process.env.CHOVY_AUTO_DISTILL === '1', everyTurns: 16 }
    this._autoDreamRunning = false
    this._autoDistillRunning = false
    this._autoEvolutionManagers = config.autoEvolutionManagers || {}

    // 5 层 prompt 参数
    this.overrideSystemPrompt = config.overrideSystemPrompt  // Layer 0
    this.coordinatorPrompt = config.coordinatorPrompt        // Layer 1
    this.agentPrompt = config.agentPrompt                    // Layer 2
    this.customSystemPrompt = config.customSystemPrompt      // Layer 3
    this.appendSystemPrompt = config.appendSystemPrompt      // Layer 4 append
    this.scratchpadDir = config.scratchpadDir                // Scratchpad

    // 消息存储
    this.messages = []
    this.compactSummary = null

    // 缓存
    this._systemPrompt = null
    this._gitStatus = null      // 延迟加载
    this._claudeMd = null       // 延迟加载

    // 统计
    this.stats = {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheCreationTokens: 0,
      totalCostUSD: 0,
      turnCount: 0,
    }

    // Auto compact 统计
    this._compactCount = 0
    this._lastUsage = null
    this._autoCompactState = config.autoCompactState || createAutoCompactState()

    // 智能上下文重建
    this._autoCheckpoint = null
    this._contextRebuilder = null
    this._abortController = null

    // 全局系统集成
    this.eventBus = getEventBus()
    this.globalState = getGlobalState()
    this.history = getCommandHistory()

    // 发布引擎启动事件
    this.eventBus.publish('engine:start', { cwd: this.cwd, model: this.model })
    this.globalState.set('engine.status', 'running')
    this.globalState.set('engine.cwd', this.cwd)
    this.globalState.set('engine.model', this.model)
  }

  // ================================================================
  // buildEffectiveSystemPrompt — 5 层优先级
  // ================================================================

  async buildSystemPrompt() {
    // 延迟加载 git 状态和 CLAUDE.md（只读一次）
    if (this._gitStatus === null) {
      this._gitStatus = getGitStatus(this.cwd)
    }
    if (this._claudeMd === null) {
      this._claudeMd = await readClaudeMd(this.cwd)
    }

    // 加载持久化记忆
    if (this._memoryContext === undefined) {
      this._memoryContext = null
      try {
        const { getMemoryManager } = await import('../memory/sharedManager.mjs')
        const baseDir = join(this.cwd, '.claude', 'memory')
        const manager = getMemoryManager(baseDir)
        this._memoryContext = await manager.loadContext(this.cwd)
      } catch (err) {
        this.eventBus.publish('memory:context:error', memoryErrorData('persistent-memory', this.cwd, err))
      }
    }

    // 加载检查点和笔记
    if (this._sessionContext === undefined) {
      this._sessionContext = null
      try {
        const { CheckpointManager } = await import('../memory/CheckpointManager.mjs')
        const { NotesManager } = await import('../memory/NotesManager.mjs')
        const baseDir = join(this.cwd, '.claude', 'memory')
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

    // 加载智能上下文
    if (this._smartContext === undefined) {
      this._smartContext = null
      try {
        const { ContextRebuilder } = await import('../context/ContextRebuilder.mjs')

        const baseDir = join(this.cwd, '.claude', 'memory')
        this._contextRebuilder = new ContextRebuilder(baseDir, { cwd: this.cwd })

        // 获取最近消息用于上下文重建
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

    // 构建 Default Prompt 的选项
    const defaultOptions = {
      cwd: this.cwd,
      appendPrompt: this.appendSystemPrompt,
      gitStatus: this._gitStatus,
      claudeMd: this._claudeMd,
      modelInfo: getModelInfo(this.model),
      coordinatorPrompt: this.coordinatorPrompt,
      scratchpadDir: this.scratchpadDir,
      memoryContext: this._memoryContext,
      sessionContext: mergeContextBlocks(this._sessionContext, this._smartContext ? `## Rebuilt Context\n\n${this._smartContext}` : ''),
    }

    // 5 层优先级构建
    const { buildOverridePrompt, buildCoordinatorPrompt, buildAgentPrompt, buildDefaultPrompt, buildCustomPrompt } = await import('../system-prompt/builder.mjs')

    let prompt
    if (this.overrideSystemPrompt) {
      // Layer 0: Override — 完全覆盖
      prompt = buildOverridePrompt(this.overrideSystemPrompt)
    } else if (this.coordinatorPrompt) {
      // Layer 1: Coordinator
      prompt = buildCoordinatorPrompt(this.coordinatorPrompt)
    } else if (this.agentPrompt) {
      // Layer 2: Agent
      prompt = buildAgentPrompt(this.agentPrompt, this.tools, { cwd: this.cwd })
    } else {
      // Layer 3+4: Custom + Default
      const defaultPrompt = buildDefaultPrompt(this.tools, defaultOptions)
      prompt = this.customSystemPrompt
        ? buildCustomPrompt(this.customSystemPrompt, '') + '\n\n---\n\n' + defaultPrompt
        : defaultPrompt
    }

    if (this.workMode && this.workMode !== 'build') {
      const modeText = this.workMode === 'plan'
        ? 'Current work mode: plan. Analyze, inspect, and propose. Do not implement project changes.'
        : this.workMode === 'compose'
          ? 'Current work mode: compose. Use design-first workflow thinking: clarify intent, plan, execute, and verify.'
          : `Current work mode: ${this.workMode}. Follow that mode's tool and workflow constraints.`
      prompt = prompt + '\n\n## Work Mode\n\n' + modeText
    }

    // ── Per-turn memory recall (cross-session, near-infinite context) ──
    if (process.env.CHOVY_DISABLE_RECALL !== '1') {
      try {
        const lastUser = (this.messages || []).slice().reverse().find(m => m && m.role === 'user')
        const userText = lastUser && lastUser.content
          ? (Array.isArray(lastUser.content)
              ? lastUser.content.map(b => (b && b.text) ? b.text : '').join(' ')
              : (typeof lastUser.content === 'string' ? lastUser.content : ''))
          : ''
        if (userText && userText.length >= 4) {
          const memDir = join(this.cwd, '.claude', 'memory')
          let llm = null
          try { llm = createLLMClient() } catch {}
          const useLlm = !!llm && process.env.CHOVY_RECALL_LLM === '1'
          const matches = await recallMemories(userText.slice(0, 800), memDir, {
            llmClient: useLlm ? llm : null,
            limit: 4,
            maxBytes: 1500,
          })
          if (matches.length) {
            const block = matches.map(m => '--- ' + m.header.filename + ' ---\n' + m.content.trim()).join('\n\n')
            prompt = prompt + '\n\n## Recalled memory\n\n' + block
          }
        }
      } catch (err) {
        this.eventBus.publish('memory:recall:error', memoryErrorData('selective-recall', this.cwd, err))
      }
    }

    this._systemPrompt = prompt
    return prompt
  }

  // ================================================================
  // getNormalizedMessages — 规范化消息 + compact 摘要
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
  // submitMessage — 主入口（集成成本追踪 + 自动压缩）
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

      // ─────────────────────────────────────────
      // 权威 token 计数
      // ─────────────────────────────────────────
      const currentTokens = tokenCountWithEstimation(messages)
      yield { type: 'token_estimate', data: { tokens: currentTokens } }

      // ─────────────────────────────────────────
      // Token 警告状态
      // ─────────────────────────────────────────
      const warningState = calculateTokenWarningState(currentTokens, this.model)
      if (warningState.level !== 'normal') {
        yield { type: 'token_warning', data: warningState }
      }

      // ─────────────────────────────────────────
      // 阻断检查 — 上下文已满，无法继续
      // ─────────────────────────────────────────
      if (warningState.level === 'blocking') {
        yield { type: 'context_blocked', data: {
          message: 'Context window is full. Run /compact before continuing.',
          tokens: currentTokens,
          percent: warningState.percent,
        }}
        return
      }

      // ─────────────────────────────────────────
      // Auto Compact 检查
      // ─────────────────────────────────────────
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
          yield { type: 'compact_failed', data: {} }
        }
        continue
      }

      // ─────────────────────────────────────────
      // API 调用
      // ─────────────────────────────────────────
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

      // ─────────────────────────────────────────
      // 成本追踪
      // ─────────────────────────────────────────
      if (result.usage) {
        const usage = normalizeUsage(result.usage)

        // 更新引擎统计
        this.stats.totalInputTokens += usage.inputTokens
        this.stats.totalOutputTokens += usage.outputTokens
        this.stats.totalCacheReadTokens += usage.cacheReadInputTokens
        this.stats.totalCacheCreationTokens += usage.cacheCreationInputTokens

        // 全局成本追踪
        const cost = recordUsage(this.model, usage)
        this.stats.totalCostUSD += cost

        // 保存 usage 到消息（用于权威 token 计数）
        this._lastUsage = usage

        // 发出 usage 事件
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

      // 纯文本 → 完成
      if (result.toolUseBlocks.length === 0) {
        if (result.assistantMessage) {
          // 附带 usage 信息
          result.assistantMessage._usage = this._lastUsage
          this.messages.push(result.assistantMessage)
        }
        // ── Goal hook: continue if user-provided stop condition is unmet ──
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

      // 有 tool_use → 执行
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
          yield { type: 'tool_result', data: { name: event.data.block.name, result: event.data.message } }
        }
      }

      // ─────────────────────────────────────────
      // 部分压缩 — 工具结果过大时截断
      // ─────────────────────────────────────────
      this.messages = partialCompact(this.messages, 10_000)

      await this._afterTurnMaintenance('tool_use')
      yield { type: 'turn_complete', data: { reason: 'tool_use' } }
    }

    yield { type: 'max_turns_reached', data: { maxTurns: this.maxTurns } }
    } finally {
      this._abortController = null
    }
  }

  // ================================================================
  // Auto Compact — 使用压缩引擎
  // ================================================================

  async _autoCompact(messages, options = {}) {
    try {
      const keepTurns = options.keepTurns || 12
      // 使用压缩引擎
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

      if (result.error || !String(result.summary || '').trim()) return false

      this.compactSummary = this.compactSummary
        ? `${this.compactSummary}\n\n${result.summary}`
        : result.summary

      // 更新消息（移除系统消息，保留压缩后的）
      // compactSummary owns the summary; runtime messages keep only real recent turns.
      this.messages = recentTurnMessages(this.messages, keepTurns)
      return true
    } catch {
      return false
    }
  }

  async _afterTurnMaintenance(reason = 'turn') {
    await this._saveCheckpoint(reason)
    this._memoryContext = undefined
    this._systemPrompt = null
    this.eventBus.publish('memory:context:invalidated', { cwd: this.cwd, sessionId: this.sessionId, reason })
    this._maybeTriggerSelfEvolution(reason)
  }

  async _saveCheckpoint(reason = 'turn') {
    try {
      const { CheckpointManager } = await import('../memory/CheckpointManager.mjs')
      const baseDir = join(this.cwd, '.claude', 'memory')
      const checkpointMgr = new CheckpointManager(baseDir)
      await checkpointMgr.save(this.sessionId, renderCheckpoint(this.messages, {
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
            if (kind === 'dream' && result?.success) {
              this._memoryContext = undefined
              this._smartContext = undefined
              this._systemPrompt = null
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
  // 公共 API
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
    this._claudeMd = null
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
  }

  /**
   * 关闭引擎，清理资源
   */
  async close() {
    this.eventBus.publish('engine:stop', { cwd: this.cwd })
    this.globalState.set('engine.status', 'stopped')

    try {
      const { closeMemoryManager } = await import('../memory/sharedManager.mjs')
      closeMemoryManager(join(this.cwd, '.claude', 'memory'))
    } catch (err) {
      this.eventBus.publish('memory:context:error', memoryErrorData('persistent-memory-close', this.cwd, err))
    }

    // 保存命令历史
    if (this.stats.turnCount > 0) {
      await this.history.add({
        type: 'query',
        cwd: this.cwd,
        model: this.model,
        turns: this.stats.turnCount,
        tokens: this.stats.totalInputTokens + this.stats.totalOutputTokens,
        cost: this.stats.totalCostUSD,
      })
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
