// ============================================================
// Coordinator - orchestrator that fans out tasks to worker sub-agents
// Port of cc-haha coordinatorMode + workerAgent pattern, adapted to
// chovy's existing runAgent / ActorRegistry stack.
//
// Each task is registered in ActorRegistry, executed via runAgentSync,
// streamed to .chovy/memory/actors/<actorId>/transcript.md, and
// emitted back to the parent as a <task-notification> XML message.
// ============================================================

import { mkdir, appendFile } from 'fs/promises'
import { join } from 'path'

import { ActorRegistry } from '../actor/ActorRegistry.mjs'
import { getBuiltInAgent } from '../agents/builtInAgents.mjs'
import { getAgentDefinition } from '../agents/loadAgentsDir.mjs'
import { AgentLoader } from '../agents/AgentLoader.mjs'
import { runAgent } from '../agents/runAgent.mjs'
import { mergeAgentDef } from '../agents/agentToolUtils.mjs'
import { getEventBus } from '../bus/index.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { Arbitrator, renderArbitration } from './Arbitrator.mjs'
import { mapWithPool } from './workerPool.mjs'
import { ModelRouter, resolveTierModel, inferTier } from '../services/model-router.mjs'

const DEFAULT_AGENT_TYPE = 'general-purpose'
const DEFAULT_MAX_WORKERS = 100

// B8：readOnly worker 的工具白名单。任何 readOnly:true 的 task，
// 其 worker 工具集被 clamp 到此集合，移除一切写/执行工具，
// 保证并行 worker 真的只读（不依赖 agentType 自律）。
const READ_ONLY_TOOL_WHITELIST = new Set([
  'FileRead', 'Read', 'Glob', 'Grep', 'LSP',
  'WebFetch', 'WebSearch',
  'MemoryRead', 'MemorySearch', 'MemoryRecall', 'NoteRead',
  'TodoWrite', 'AskUserQuestion',
])
const WRITE_TOOLS_TO_BLOCK = new Set(['FileWrite', 'FileEdit', 'NotebookEdit', 'Bash', 'Agent'])

function clampToReadOnlyTools(agentDef) {
  if (!agentDef) return agentDef
  const tools = agentDef.tools
  let clampedTools
  if (!tools || (Array.isArray(tools) && tools.includes('*'))) {
    // 通配工具集：替换为显式只读白名单
    clampedTools = [...READ_ONLY_TOOL_WHITELIST]
  } else if (Array.isArray(tools)) {
    // 显式列表：移除写工具，保留只读工具
    clampedTools = tools.filter(t => !WRITE_TOOLS_TO_BLOCK.has(t))
  } else {
    clampedTools = tools
  }
  // 同时确保 disallowedTools 显式列出写工具（双保险）
  const existingDisallowed = Array.isArray(agentDef.disallowedTools) ? agentDef.disallowedTools : []
  const disallowedTools = [...new Set([...existingDisallowed, ...WRITE_TOOLS_TO_BLOCK])]
  return { ...agentDef, tools: clampedTools, disallowedTools }
}
// B1：默认并发提升到 24（原 8 过于保守）。100 是批量上限，真实并发由本值决定。
// 多 provider 矩阵下 24 更平衡成本/吞吐；仍可经 CHOVY_SWARM_CONCURRENCY 调整，
// 最大不超过 maxWorkers(=100)。要真正 100 并发需显式设 CHOVY_SWARM_CONCURRENCY=100。
const DEFAULT_MAX_CONCURRENT_WORKERS = Math.max(
  1,
  Math.min(100, Number(process.env.CHOVY_SWARM_CONCURRENCY) || 24),
)

function nowIso() { return new Date().toISOString() }

function renderTaskNotification({ actorId, agentType, status, summary, output }) {
  const lines = [
    `<task-notification actor="${actorId}" agent="${agentType}" status="${status}" time="${nowIso()}">`,
  ]
  if (summary) lines.push(`  <summary>${escapeXml(summary)}</summary>`)
  if (output) lines.push(`  <output><![CDATA[${truncate(output, 4000)}]]></output>`)
  lines.push('</task-notification>')
  return lines.join('\n')
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function truncate(s, n) {
  s = String(s ?? '')
  return s.length > n ? s.slice(0, n) + `\n...[truncated ${s.length - n} chars]` : s
}

function abortReason(signal) {
  return signal?.reason?.message || signal?.reason || 'aborted'
}

/**
 * B5：判断错误是否为可重试的 LLM 类错误（而非业务/权限错误）。
 * 覆盖：HTTP 5xx、连接/超时、限流。不覆盖 abort 与业务异常。
 */
function isRetryableLlmError(err) {
  const msg = String(err?.message || err || '').toLowerCase()
  if (!msg) return false
  // 明确不可重试的信号
  if (msg.includes('abort') || msg.includes('cancel')) return false
  // 可重试的信号
  return (
    msg.includes('5') && /\b5\d{2}\b/.test(msg)          // HTTP 5xx
    || msg.includes('econn')                              // ECONNRESET/ECONNREFUSED
    || msg.includes('etimedout') || msg.includes('timeout')
    || msg.includes('rate') && msg.includes('limit')      // rate limit
    || msg.includes('429')
    || msg.includes('service unavailable')
    || msg.includes('bad gateway')
    || msg.includes('internal server error')
    || msg.includes('overloaded')
  )
}

export class Coordinator {
  /**
   * @param {object} options
   * @param {string} options.cwd
   * @param {string} [options.sessionId]
   * @param {string} [options.baseDir]            override transcript root
   * @param {string} [options.providerKey]
   * @param {object} [options.provider]
   * @param {string} [options.model]
   * @param {ActorRegistry} [options.registry]    inject for tests
   * @param {(params)=>AsyncGenerator} [options.runAgentImpl] inject for tests
   */
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.sessionId = options.sessionId || `session_${Date.now().toString(36)}`
    this.baseDir = options.baseDir || join(this.cwd, '.chovy', 'memory')
    this.actorsDir = join(this.baseDir, 'actors')
    this.providerKey = options.providerKey || null
    this.provider = options.provider || null
    this.model = options.model || null
    this.runtimeConfig = options.runtimeConfig || options.config || {}
    this.permissionCtx = options.permissionCtx || null
    this.maxWorkers = options.maxWorkers || DEFAULT_MAX_WORKERS
    // 并发上限必须 ≤ 批量上限 maxWorkers，防止误配（如 maxConcurrentWorkers:1000）
    // 导致瞬时 1000 个在飞 worker 触发 OOM 或 provider 限流封禁。
    const requestedConcurrency = Math.max(1, Number(options.maxConcurrentWorkers || DEFAULT_MAX_CONCURRENT_WORKERS))
    this.maxConcurrentWorkers = Math.min(this.maxWorkers, requestedConcurrency)
    this.signal = options.signal || null
    this.eventBus = options.eventBus || getEventBus()
    this._ownsRegistry = !options.registry
    this.registry = options.registry || new ActorRegistry(join(this.baseDir, 'registry'))
    this._runAgent = options.runAgentImpl || runAgent
    this._agentLoaderFactory = options.agentLoaderFactory || (() => new AgentLoader({ cwd: this.cwd }))
    this._agentDefinitionsPromise = null
    this._baseAgentDefCache = new Map()
    this.notifications = []
    // 裁判聚合器：可注入（测试），默认惰性创建。
    // B2：arbitrate 默认跟随 env（CHOVY_ARBITRATE），与 CoordinatorTool 对齐。
    // 由 runTasks({ arbitrate: true/false }) 或构造 arbitrate:true 显式启用/覆盖。
    this.arbitrator = options.arbitrator || null
    const envArbitrate = process.env.CHOVY_ARBITRATE
    const envArbitrateOn = envArbitrate !== '0' && envArbitrate !== 'false' && envArbitrate !== 'off'
    this.arbitrate = options.arbitrate === true || (options.arbitrate === undefined && envArbitrateOn)
  }

  /**
   * Run a batch of worker tasks.
   * Read-only tasks run in parallel; write tasks run sequentially.
   *
   * @param {Array<{prompt: string, agentType?: string, description?: string, readOnly?: boolean, maxTurns?: number, agentDef?: object, model?: string, providerKey?: string}>} tasks
   * @param {object} [options]
   * @param {boolean} [options.arbitrate]  若为 true，完成后调用裁判聚合（覆盖构造默认）
   * @param {string}  [options.task]       原始任务描述，供裁判提升聚合质量
   * @returns {Promise<Array<{actorId, agent, status, output, error?, notification}>>}
   */
  async runTasks(tasks, options = {}) {
    if (!Array.isArray(tasks)) throw new Error('Coordinator tasks must be an array')
    if (tasks.length > this.maxWorkers) {
      throw new Error(`Coordinator supports at most ${this.maxWorkers} worker tasks per dispatch; received ${tasks.length}`)
    }
    if (this.signal?.aborted) {
      return tasks.map(t => this._cancelledResult(t, abortReason(this.signal)))
    }

    const parallel = []
    const serial = []
    tasks.forEach((task, index) => {
      // B7：尊重 background 语义。verification 等代理设 background:true，
      // 此前因未标 readOnly 被塞进串行路径，忽略其 background 标志。
      // 现在把 background 任务也归入并行（它们是异步/非阻塞的，可安全 fan-out）。
      const isBackground = task.background === true
        || task.agentDef?.background === true
        || this._resolveBaseAgentDef(task.agentType || DEFAULT_AGENT_TYPE)?.background === true
      const runInParallel = task.readOnly || isBackground
      ;(runInParallel ? parallel : serial).push({ task, index })
    })

    const out = new Array(tasks.length)
    if (parallel.length) {
      const results = await this._runConcurrent(parallel, this.maxConcurrentWorkers)
      for (const { index, result } of results) out[index] = result
    }
    for (const { task, index } of serial) {
      if (this.signal?.aborted) {
        out[index] = this._cancelledResult(task, abortReason(this.signal))
        continue
      }
      out[index] = await this._runOne(task)
    }
    const results = out.filter(Boolean)

    // 可选裁判聚合：把 N 个 worker 的输出聚合成标准化结论。
    const wantArbitrate = options.arbitrate === true || (options.arbitrate === undefined && this.arbitrate)
    if (wantArbitrate && results.length > 0) {
      const arbitrator = this.arbitrator || new Arbitrator({
        providerKey: this.providerKey || undefined,
        // B3：裁判模型分离——优先用 ModelRouter 选 verify 档模型（通常更强），
        // 让裁判与 worker 不同模型，真正实现"裁判分工"。无可用 verify 模型时
        // 回退到 undefined（用默认 provider）。Arbitrator 内部对单 worker/全员一致
        // 有智能门控（B2），不浪费 judge 调用。
        model: this._resolveJudgeModel(),
        eventBus: this.eventBus,
        signal: this.signal || undefined,
      })
      try {
        const arbitration = await arbitrator.arbitrate(results, {
          task: options.task || (tasks[0]?.description || ''),
        })
        this.lastArbitration = arbitration
        this.notifications.push(`<arbitration>\n${renderArbitration(arbitration)}\n</arbitration>`)
        this.eventBus.publish('coordinator:arbitration', {
          sessionId: this.sessionId,
          mode: arbitration.mode,
          confidence: arbitration.confidence,
          ok: arbitration.ok,
        })
      } catch (err) {
        this.lastArbitration = { ok: false, mode: 'degraded', error: err?.message || String(err) }
        this.eventBus.publish('coordinator:arbitration:error', {
          sessionId: this.sessionId,
          error: err?.message || String(err),
        })
      }
    }

    return results
  }

  async _runConcurrent(items, limit) {
    // B1：使用有界并发池（mapWithPool），保持输入顺序、错误隔离、abort 感知。
    const results = await mapWithPool(items, async (item) => {
      if (this.signal?.aborted) {
        return { index: item.index, result: this._cancelledResult(item.task, abortReason(this.signal)) }
      }
      return { index: item.index, result: await this._runOne(item.task) }
    }, limit, this.signal || undefined)
    // P1.8：workerPool 把 fn 抛错包成 {__poolError:true, error}（无 index/result 字段）。
    // 此前 _runConcurrent 直接返回这些信封，调用方 for(const {index,result} of results)
    // 会解构出 undefined，静默丢错。现在显式检测信封并把错误转为 worker 失败结果。
    return results.map((entry, i) => {
      if (entry && entry.__poolError) {
        const item = items[i]
        return {
          index: item?.index ?? i,
          // 复用 _definitionErrorResult 产出统一的失败结果结构（含 notification + 事件）
          result: this._definitionErrorResult(item?.task || {}, entry.error),
        }
      }
      return entry
    })
  }

  /**
   * P1.8：消费一个 worker agent 的事件流，把输出累积进 acc。
   * 此前 try 块与 retry 块各自内联了一份事件 switch（text_delta/tool_use_start/
   * tool_result/agent_error/agent_complete/aborted），是明显的复制粘贴。
   * 抽取为单一方法，消除重复，保证两条路径行为一致。
   *
   * @param {object} runOpts - 传给 _runAgent 的参数
   * @param {{output:string, toolCalls:number, error:null|string, status:string}} acc - 累加器（原地修改）
   * @param {(text:string)=>Promise<void>} appendTranscript - transcript 追加函数
   */
  async _consumeWorkerEvents(runOpts, acc, appendTranscript) {
    for await (const ev of this._runAgent(runOpts)) {
      if (ev.type === 'aborted') {
        acc.error = ev.data?.reason || abortReason(this.signal)
        acc.status = 'cancelled'
        break
      }
      if (ev.type === 'text_delta') {
        acc.output += ev.data.text
        await appendTranscript(ev.data.text)
      } else if (ev.type === 'tool_use_start') {
        acc.toolCalls++
        await appendTranscript(`\n\n[tool_use: ${ev.data.name || ''}]\n`)
      } else if (ev.type === 'tool_result') {
        const t = (ev.data?.output || ev.data?.result || '').toString()
        await appendTranscript(`\n[tool_result] ${truncate(t, 800)}\n`)
      } else if (ev.type === 'agent_error') {
        acc.error = ev.data.error
        acc.status = 'failed'
        break
      } else if (ev.type === 'agent_complete') {
        acc.status = 'completed'
        break
      }
    }
  }

  /**
   * Convenience: run a single task and return the notification text.
   */
  async dispatch(task) {
    const [res] = await this.runTasks([task])
    return res
  }

  async _runOne(task) {
    const agentType = task.agentType || DEFAULT_AGENT_TYPE
    if (this.signal?.aborted) {
      return this._cancelledResult(task, abortReason(this.signal))
    }

    let agentDef
    try {
      agentDef = task.agentDef || await this._resolveAgentDef(agentType) || getBuiltInAgent(DEFAULT_AGENT_TYPE)
    } catch (err) {
      return this._definitionErrorResult(task, err)
    }

    if (!agentDef) {
      const notification = renderTaskNotification({
        actorId: 'none', agentType, status: 'failed', summary: 'unknown agent type', output: '',
      })
      this.notifications.push(notification)
      return { actorId: null, agent: agentType, status: 'failed', error: 'unknown agent type', output: '', notification }
    }

    // 异构 worker：task 级别的 model/provider 覆盖注入到 agentDef，
    // 复用 resolveAgentRuntime 现有解析路径（零侵入）。
    // task.model 形如 'glm/glm-4-plus' 或 'glm-4-plus'。
    let effectiveAgentDef = agentDef
    if (task.model || task.providerKey) {
      effectiveAgentDef = {
        ...agentDef,
        ...(task.model ? { model: task.model } : {}),
        ...(task.providerKey ? { providerKey: task.providerKey, provider: task.providerKey } : {}),
      }
    }

    // B8：readOnly 强制工具集 clamp。task.readOnly 决定并行/串行，但此前不校验
    // 实际工具集——readOnly:true + general-purpose(工具['*']) 仍能在并行 worker 里写文件。
    // 此处对 readOnly task 强制限定到只读白名单，移除写工具，保证并行 worker 真的只读。
    if (task.readOnly) {
      effectiveAgentDef = clampToReadOnlyTools(effectiveAgentDef)
    }

    const actor = await this.registry.register({
      sessionId: this.sessionId,
      agent: agentType,
      description: task.description || (task.prompt || '').slice(0, 80),
      mode: 'foreground',
      contextMode: 'none',
      background: false,
    })
    await this.registry.updateStatus(this.sessionId, actor.actorId, 'running')
    this.eventBus.publish('coordinator:worker:start', {
      sessionId: this.sessionId,
      actorId: actor.actorId,
      agentType,
      description: task.description || '',
    })

    const transcriptDir = join(this.actorsDir, actor.actorId)
    const transcriptPath = join(transcriptDir, 'transcript.md')
    try {
      await mkdir(transcriptDir, { recursive: true })
      await atomicWriteFile(transcriptPath, `# Actor ${actor.actorId} (${agentType})\n\nTask: ${task.description || ''}\n\n## Prompt\n\n${task.prompt}\n\n## Transcript\n\n`, 'utf-8')
    } catch (err) {
      const error = `transcript initialization failed: ${err.message}`
      await this.registry.updateStatus(this.sessionId, actor.actorId, 'failed', error)
      this.eventBus.publish('coordinator:worker:error', {
        sessionId: this.sessionId,
        actorId: actor.actorId,
        agentType,
        status: 'failed',
        error,
        toolCalls: 0,
      })
      const notification = renderTaskNotification({
        actorId: actor.actorId,
        agentType,
        status: 'failed',
        summary: error,
        output: '',
      })
      this.notifications.push(notification)
      return {
        actorId: actor.actorId,
        agent: agentType,
        status: 'failed',
        output: '',
        error,
        toolCalls: 0,
        transcriptPath,
        notification,
      }
    }

    let output = ''
    let toolCalls = 0
    let error = null
    let status = 'completed'
    const appendTranscript = async content => {
      try {
        await appendFile(transcriptPath, content, 'utf-8')
      } catch (err) {
        throw new Error(`transcript append failed: ${err.message}`)
      }
    }

    try {
      // 异构 worker：task 可指定自己的 model/providerKey 覆盖父级默认，
      // 实现多模型组合调度（如 Explore worker 用便宜模型，reasoning worker 用强模型）。
      // task 级别的 model 已在 effectiveAgentDef 里生效，这里把 parentModel 也对齐，
      // 保证 resolveAgentRuntime 在 inherit 模式下也能拿到正确模型。
      const taskModel = task.model || this.model || undefined
      const taskProviderKey = task.providerKey || this.providerKey || undefined
      const acc = { output: '', toolCalls: 0, error: null, status: 'completed' }
      await this._consumeWorkerEvents({
        prompt: task.prompt,
        agentDef: effectiveAgentDef,
        cwd: this.cwd,
        parentModel: taskModel,
        maxTurns: task.maxTurns || effectiveAgentDef.maxTurns || 12,
        provider: this.provider || undefined,
        providerKey: taskProviderKey,
        config: this.runtimeConfig,
        signal: this.signal || undefined,
        permissionCtx: this.permissionCtx || undefined,
      }, acc, appendTranscript)
      output = acc.output
      toolCalls = acc.toolCalls
      error = acc.error
      status = acc.status
    } catch (err) {
      error = err.message
      status = 'failed'
      // B5：LLM 类失败（非 abort）时，尝试用相邻档模型重试 1 次。
      // 仅在 autoRoute 启用、未 abort、且本任务未已重试时触发。
      const shouldRetry = !task.__retried
        && !this.signal?.aborted
        && isRetryableLlmError(err)
      if (shouldRetry) {
        const fallbackModel = this._resolveFallbackModel(task)
        if (fallbackModel) {
          this.eventBus.publish('coordinator:worker:retry', {
            sessionId: this.sessionId,
            actorId: actor.actorId,
            agentType,
            originalModel: task.model || this.model,
            fallbackModel,
            error,
          })
          // P1.8：用相邻档模型重跑一次（复用 _consumeWorkerEvents，消除重复的事件 switch）
          try {
            const retryDef = { ...effectiveAgentDef, model: fallbackModel }
            const retryTask = { ...task, model: fallbackModel, __retried: true }
            const acc = { output: '', toolCalls: 0, error: null, status: 'completed' }
            await this._consumeWorkerEvents({
              prompt: retryTask.prompt,
              agentDef: retryDef,
              cwd: this.cwd,
              parentModel: fallbackModel,
              maxTurns: retryTask.maxTurns || effectiveAgentDef.maxTurns || 12,
              provider: this.provider || undefined,
              providerKey: this.providerKey || undefined,
              config: this.runtimeConfig,
              signal: this.signal || undefined,
              permissionCtx: this.permissionCtx || undefined,
            }, acc, appendTranscript)
            output = acc.output
            toolCalls = acc.toolCalls
            error = acc.error
            status = acc.status
            if (status === 'completed') {
              // 重试成功：追加 transcript 标记，跳出错误处理
              await appendTranscript(`\n\n[recovered via fallback model: ${fallbackModel}]\n`)
            }
          } catch (retryErr) {
            // 重试也失败：保留重试错误信息
            error = `${error} | retry(${fallbackModel}) also failed: ${retryErr.message}`
            status = 'failed'
          }
        }
      }
    }

    await this.registry.updateStatus(this.sessionId, actor.actorId, status, error || 'ok')
    const eventName = status === 'cancelled'
      ? 'coordinator:worker:cancelled'
      : error ? 'coordinator:worker:error' : 'coordinator:worker:end'
    this.eventBus.publish(eventName, {
      sessionId: this.sessionId,
      actorId: actor.actorId,
      agentType,
      status,
      error,
      toolCalls,
    })

    const notification = renderTaskNotification({
      actorId: actor.actorId,
      agentType,
      status,
      summary: error || (output ? output.slice(0, 200).replace(/\s+/g, ' ') : '(no output)'),
      output,
    })
    this.notifications.push(notification)

    return {
      actorId: actor.actorId,
      agent: agentType,
      status,
      output,
      error,
      toolCalls,
      transcriptPath,
      notification,
    }
  }

  collectNotifications() {
    const out = this.notifications.slice()
    this.notifications.length = 0
    return out
  }

  _cancelledResult(task = {}, reason = 'aborted') {
    const agentType = task.agentType || DEFAULT_AGENT_TYPE
    const notification = renderTaskNotification({
      actorId: 'none',
      agentType,
      status: 'cancelled',
      summary: reason,
      output: '',
    })
    this.notifications.push(notification)
    return { actorId: null, agent: agentType, status: 'cancelled', output: '', error: reason, notification }
  }

  _definitionErrorResult(task = {}, err) {
    const agentType = task.agentType || DEFAULT_AGENT_TYPE
    const error = `agent definition resolution failed: ${err.message}`
    const notification = renderTaskNotification({
      actorId: 'none',
      agentType,
      status: 'failed',
      summary: error,
      output: '',
    })
    this.notifications.push(notification)
    this.eventBus.publish('coordinator:worker:error', {
      sessionId: this.sessionId,
      actorId: null,
      agentType,
      status: 'failed',
      error,
      toolCalls: 0,
    })
    return { actorId: null, agent: agentType, status: 'failed', output: '', error, toolCalls: 0, notification }
  }

  async _loadAgentDefinitions() {
    if (!this._agentDefinitionsPromise) {
      const loader = this._agentLoaderFactory()
      this._agentDefinitionsPromise = Promise.resolve(loader.load(this.runtimeConfig))
    }
    return this._agentDefinitionsPromise
  }

  _resolveBaseAgentDef(agentType) {
    if (!this._baseAgentDefCache.has(agentType)) {
      this._baseAgentDefCache.set(agentType, getBuiltInAgent(agentType) || getAgentDefinition(agentType, this.cwd) || null)
    }
    return this._baseAgentDefCache.get(agentType)
  }

  async _resolveAgentDef(agentType) {
    const base = this._resolveBaseAgentDef(agentType)

    const agents = await this._loadAgentDefinitions()
    const agent = agents.find(a => a.name === agentType || a.agentType === agentType)
    if (!agent) return base
    return mergeAgentDef(base, {
      agentType: agent.agentType || agent.name,
      whenToUse: agent.description || '',
      source: agent.source || 'config',
      tools: agent.tools || ['*'],
      model: agent.model || 'inherit',
      provider: agent.provider,
      providerKey: agent.providerKey || agent.provider,
      apiKey: agent.apiKey,
      baseURL: agent.baseURL,
      maxTurns: agent.maxTurns || agent.steps || 12,
      permissionMode: typeof agent.permissionMode === 'string'
        ? agent.permissionMode
        : typeof agent.permission === 'string' ? agent.permission : undefined,
      color: agent.color,
      hasPrompt: !!agent.prompt,
      getSystemPrompt: () => agent.prompt || '',
    })
  }

  /**
   * B3：为裁判选一个与 worker 不同的 verify 档模型。
   * 优先 ModelRouter.selectVerifyModel()；若该模型恰好等于 worker 模型，
   * 仍返回它（单 provider 安装下无更好选择），但 Arbitrator 的智能门控
   * （单 worker/全员一致跳过 judge）会避免无谓成本。
   * @returns {string|undefined}
   */
  _resolveJudgeModel() {
    try {
      const router = new ModelRouter({ config: this.runtimeConfig })
      const verifyModel = router.selectVerifyModel()
      return verifyModel || undefined
    } catch {
      return undefined
    }
  }

  /**
   * B5：为失败 worker 选一个相邻档回退模型（不同于当前 model）。
   * 用 ModelRouter 解析 task 的 tier，取相邻档第一个可用模型。
   * 若无可用回退（如单 provider），返回 null（不重试）。
   * @returns {string|null}
   */
  _resolveFallbackModel(task) {
    try {
      // 用 inferTier + resolveTierModel 的回退链，取与当前 model 不同的第一个可用。
      const taskTier = inferTier(task)
      const { model } = resolveTierModel(taskTier, this.runtimeConfig)
      const currentModel = task.model || this.model
      if (model && model !== currentModel) return model
      // 当前档命中就是 current model，尝试其他档取不同模型
      for (const altTier of ['strong-reason', 'verify', 'standard', 'cheap-explore']) {
        if (altTier === taskTier) continue
        const { model: altModel } = resolveTierModel(altTier, this.runtimeConfig)
        if (altModel && altModel !== currentModel) return altModel
      }
      return null
    } catch {
      return null
    }
  }

  close() {
    if (this._ownsRegistry) {
      try { this.registry.close() } catch {}
    }
  }
}
