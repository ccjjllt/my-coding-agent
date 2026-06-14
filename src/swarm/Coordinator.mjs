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
import { getEventBus } from '../bus/index.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { Arbitrator, renderArbitration } from './Arbitrator.mjs'

const DEFAULT_AGENT_TYPE = 'general-purpose'
const DEFAULT_MAX_WORKERS = 100
// 提高默认并发度：原 4 过于保守，现代多 provider 场景 8 更平衡。
// 仍可通过构造参数 maxConcurrentWorkers 或 env CHOVY_SWARM_CONCURRENCY 调整。
const DEFAULT_MAX_CONCURRENT_WORKERS = Math.max(
  1,
  Number(process.env.CHOVY_SWARM_CONCURRENCY) || 8,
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

function mergeAgentDef(base, override) {
  if (!override) return base
  if (!base) return override
  return {
    ...base,
    ...override,
    agentType: base.agentType || override.agentType,
    whenToUse: override.whenToUse || override.description || base.whenToUse || '',
    getSystemPrompt: override.hasPrompt ? override.getSystemPrompt : base.getSystemPrompt,
    tools: override.tools || base.tools,
    disallowedTools: override.disallowedTools || base.disallowedTools,
  }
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
    this.maxConcurrentWorkers = Math.max(1, Number(options.maxConcurrentWorkers || DEFAULT_MAX_CONCURRENT_WORKERS))
    this.signal = options.signal || null
    this.eventBus = options.eventBus || getEventBus()
    this._ownsRegistry = !options.registry
    this.registry = options.registry || new ActorRegistry(join(this.baseDir, 'registry'))
    this._runAgent = options.runAgentImpl || runAgent
    this._agentLoaderFactory = options.agentLoaderFactory || (() => new AgentLoader({ cwd: this.cwd }))
    this._agentDefinitionsPromise = null
    this._baseAgentDefCache = new Map()
    this.notifications = []
    // 裁判聚合器：可注入（测试），默认惰性创建。arbitrate 默认关闭，
    // 由 runTasks({ arbitrate: true }) 或构造 arbitrate:true 启用。
    this.arbitrator = options.arbitrator || null
    this.arbitrate = options.arbitrate === true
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
      ;(task.readOnly ? parallel : serial).push({ task, index })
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
        model: undefined, // 让裁判用默认配置（可能不同于 worker），实现"裁判模型"分工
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
    const results = []
    let next = 0
    const worker = async () => {
      while (next < items.length) {
        const item = items[next++]
        if (this.signal?.aborted) {
          results.push({ index: item.index, result: this._cancelledResult(item.task, abortReason(this.signal)) })
          continue
        }
        results.push({ index: item.index, result: await this._runOne(item.task) })
      }
    }
    const width = Math.min(limit, items.length)
    await Promise.all(Array.from({ length: width }, () => worker()))
    return results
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
      for await (const ev of this._runAgent({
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
      })) {
        if (ev.type === 'aborted') {
          error = ev.data?.reason || abortReason(this.signal)
          status = 'cancelled'
          break
        }
        if (ev.type === 'text_delta') {
          output += ev.data.text
          await appendTranscript(ev.data.text)
        } else if (ev.type === 'tool_use_start') {
          toolCalls++
          await appendTranscript(`\n\n[tool_use: ${ev.data.name || ''}]\n`)
        } else if (ev.type === 'tool_result') {
          const t = (ev.data?.output || ev.data?.result || '').toString()
          await appendTranscript(`\n[tool_result] ${truncate(t, 800)}\n`)
        } else if (ev.type === 'agent_error') {
          error = ev.data.error
          status = 'failed'
          break
        } else if (ev.type === 'agent_complete') {
          status = 'completed'
          break
        }
      }
    } catch (err) {
      error = err.message
      status = 'failed'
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

  close() {
    if (this._ownsRegistry) {
      try { this.registry.close() } catch {}
    }
  }
}
