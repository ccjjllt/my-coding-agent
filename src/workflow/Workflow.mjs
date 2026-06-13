// ============================================================
// Workflow �?工作流编排系�?// DAG 任务编排 + Agent 集成
// ============================================================

import { EventEmitter } from 'events'
import { randomBytes } from 'crypto'
import { getEventBus } from '../bus/index.mjs'
import { getGlobalState } from '../state/index.mjs'

/**
 * @typedef {Object} WorkflowStep
 * @property {string} name - 步骤
   * @property {Function} handler - 处理函数
 * @property {string[]} dependsOn - 依赖步骤
 * @property {number} timeout - 超时时间
 * @property {number} retries - 重试次数
 * @property {'pending'|'running'|'completed'|'failed'|'skipped'} status
 * @property {any} result - 执行结果
 * @property {string} [error] - 错误信息
 */

export class Workflow extends EventEmitter {
  constructor(name, options = {}) {
    super()
    this.id = `wf_${randomBytes(4).toString('hex')}`
    this.name = name
    this.steps = []
    this.status = 'idle'
    this.results = new Map()
    this.context = options.context || {}
    this.eventBus = getEventBus()
    this.globalState = getGlobalState()
    this.startTime = null
    this.endTime = null
    this.createdAt = Date.now()
  }

  addStep(name, handler, options = {}) {
    const step = {
      name,
      handler,
      dependsOn: options.dependsOn || [],
      timeout: options.timeout || 60000,
      retries: options.retries || 0,
      status: 'pending',
      result: null,
      error: null,
      startTime: null,
      endTime: null,
    }
    this.steps.push(step)
    return this
  }

  /**
   * 添加 Agent 步骤
   */
  addAgentStep(name, prompt, options = {}) {
    return this.addStep(name, async (context, results) => {
      const { runAgentSync } = await import('../agents/index.mjs')
      return runAgentSync({
        prompt,
        agentDef: { name: options.agent || 'general-purpose' },
        cwd: context.cwd || process.cwd(),
        parentMessages: context.messages || [],
        parentModel: context.model,
        provider: context.provider,
        providerKey: context.providerKey,
        config: context.runtimeConfig,
        permissionCtx: context.permissionCtx,
      })
    }, options)
  }

  /**
   * 添加条件步骤
   */
  addConditionalStep(name, condition, handler, options = {}) {
    return this.addStep(name, async (context, results) => {
      if (typeof condition === 'function') {
        if (!condition(context, results)) {
          return { skipped: true, reason: 'Condition not met' }
        }
      } else if (typeof condition === 'string') {
        if (!results.has(condition)) {
          return { skipped: true, reason: `Dependency ${condition} not completed` }
        }
      }
      return handler(context, results)
    }, options)
  }

  /**
   * 执行工作�?   */
  async execute(context = {}) {
    this.status = 'running'
    this.startTime = Date.now()
    const mergedContext = { ...this.context, ...context }

    this.emit('start', { workflow: this.name })
    this.eventBus.publish('workflow:start', { id: this.id, name: this.name })
    this.globalState.set('workflow.current', this.name)

    const executed = new Set()
    const pending = [...this.steps]

    while (pending.length > 0) {
      // 找到可以执行的步�
      const ready = pending.filter(s =>
        s.status === 'pending' && s.dependsOn.every(d => executed.has(d))
      )

      if (ready.length === 0) {
        // 检查是否有卡住的步�
        const stuck = pending.filter(s => s.status === 'pending')
        if (stuck.length > 0) {
          stuck.forEach(s => { s.status = 'skipped'; s.error = 'Dependency not met' })
        }
        break
      }

      // 并行执行就绪步骤
      const results = await Promise.allSettled(
        ready.map(step => this._executeStep(step, mergedContext))
      )

      for (let i = 0; i < ready.length; i++) {
        const step = ready[i]
        if (results[i].status === 'fulfilled') {
          this.results.set(step.name, results[i].value)
          if (results[i].value?.skipped) {
            step.status = 'skipped'
          } else {
            step.status = 'completed'
          }
        } else {
          step.status = 'failed'
          step.error = results[i].reason?.message || 'Unknown error'
          this.results.set(step.name, { error: step.error })
        }
        executed.add(step.name)
        pending.splice(pending.indexOf(step), 1)
      }
    }

    this.status = this.steps.every(s => s.status === 'completed' || s.status === 'skipped')
      ? 'completed'
      : 'failed'
    this.endTime = Date.now()

    const summary = {
      workflow: this.name,
      status: this.status,
      duration: this.endTime - this.startTime,
      steps: this.steps.map(s => ({ name: s.name, status: s.status, duration: s.endTime ? s.endTime - s.startTime : null })),
      results: Object.fromEntries(this.results),
    }

    this.emit('complete', summary)
    this.eventBus.publish('workflow:complete', { id: this.id, ...summary })
    this.globalState.set('workflow.current', null)

    return summary
  }

  async _executeStep(step, context) {
    step.status = 'running'
    step.startTime = Date.now()
    this.emit('step:start', { step: step.name })
    this.eventBus.publish('workflow:step:start', { workflowId: this.id, step: step.name })

    let lastError
    for (let attempt = 0; attempt <= step.retries; attempt++) {
      try {
        const result = await Promise.race([
          step.handler(context, this.results),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), step.timeout))
        ])
        step.result = result
        step.endTime = Date.now()
        this.emit('step:complete', { step: step.name, result })
        return result
      } catch (err) {
        lastError = err
        if (attempt < step.retries) {
          await new Promise(r => setTimeout(r, 1000 * (attempt + 1)))
        }
      }
    }
    step.endTime = Date.now()
    throw lastError
  }

  getStatus() {
    return {
      id: this.id,
      name: this.name,
      status: this.status,
      steps: this.steps.length,
      completed: this.steps.filter(s => s.status === 'completed').length,
      failed: this.steps.filter(s => s.status === 'failed').length,
    }
  }
}

export class WorkflowEngine extends EventEmitter {
  constructor() {
    super()
    this.workflows = new Map()
    this.eventBus = getEventBus()
  }

  create(name, options) {
    const wf = new Workflow(name, options)
    this.workflows.set(wf.id, wf)
    this.eventBus.publish('workflow:created', { id: wf.id, name })
    return wf
  }

  get(id) {
    return this.workflows.get(id)
  }

  list() {
    return Array.from(this.workflows.values()).map(w => w.getStatus())
  }

  async execute(id, context) {
    const wf = this.workflows.get(id)
    if (!wf) throw new Error(`Workflow not found: ${id}`)
    return wf.execute(context)
  }
}

const _instance = new WorkflowEngine()
export function getWorkflowEngine() { return _instance }
