// ============================================================
// SpawnManager - background/foreground sub-agent runner.
// Persists actor lifecycle in ActorRegistry, streams transcript to disk,
// and lets the orchestrator inspect / cancel them.
//
// When no LLM provider is configured (no API key in env), spawn() records a
// clear failed actor instead of pretending work ran. Tests can pass
// `forceRun=true` with an injected runner for deterministic offline coverage.
// ============================================================

import { join } from 'path'
import { mkdir, appendFile } from 'fs/promises'
import { mkdirSync } from 'fs'

import { ActorRegistry } from './ActorRegistry.mjs'
import { getBuiltInAgent } from '../agents/builtInAgents.mjs'
import { runAgent } from '../agents/runAgent.mjs'
import { findConfiguredProvider } from '../services/providers.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

export class SpawnManager {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir
    mkdirSync(dataDir, { recursive: true })
    this.registry = new ActorRegistry(join(dataDir, 'actors'))
    this._cancelSignals = new Map()
    this._abortControllers = new Map()
    this._backgroundTasks = new Set()
    this._closed = false
    this._runAgent = options.runAgent || runAgent
    this._actorRoot = options.actorRoot || join(dataDir, 'actors-transcripts')
    this._forceRun = !!options.forceRun
  }

  async spawn({ sessionId, agentType, task, description, contextMode = 'none', background = false, parentActorId = null, forceRun = false }) {
    const mode = background ? 'background' : 'foreground'
    const actor = await this.registry.register({
      sessionId,
      agent: agentType,
      description,
      mode,
      contextMode,
      background,
      parentActorId,
    })

    await this._safeUpdateStatus(sessionId, actor.actorId, 'running')

    const shouldActuallyRun = this._forceRun || forceRun || !!findConfiguredProvider()
    if (!shouldActuallyRun) {
      const message = 'No provider configured; set an API key or pass forceRun for an injected offline runner'
      await this._safeUpdateStatus(sessionId, actor.actorId, 'failed', message)
      return { actorId: actor.actorId, sessionId, status: 'failed', output: '', error: message }
    }

    const key = this._actorKey(sessionId, actor.actorId)
    const abortController = new AbortController()
    this._abortControllers.set(key, abortController)
    if (this._isCancelled(sessionId, actor.actorId)) {
      abortController.abort(new Error('cancelled before execution'))
    }

    const runCtx = { sessionId, actorId: actor.actorId, agentType, task, contextMode, signal: abortController.signal }
    if (background) {
      const taskPromise = this._runOnce(runCtx)
        .catch(err => this._safeUpdateStatus(sessionId, actor.actorId, 'failed', err.message))
        .finally(() => this._backgroundTasks.delete(taskPromise))
      this._backgroundTasks.add(taskPromise)
      return { actorId: actor.actorId, sessionId, status: 'running' }
    }

    const result = await this._runOnce(runCtx)
    return { actorId: actor.actorId, sessionId, status: result.status, output: result.output, error: result.error }
  }

  async _runOnce({ sessionId, actorId, agentType, task, signal }) {
    await this._safeUpdateTurn(sessionId, actorId)

    if (this._isCancelled(sessionId, actorId)) {
      await this._safeUpdateStatus(sessionId, actorId, 'cancelled', 'Cancelled before execution')
      return { status: 'cancelled', output: '' }
    }

    const agentDef = getBuiltInAgent(agentType) || getBuiltInAgent('general-purpose')
    if (!agentDef) {
      await this._safeUpdateStatus(sessionId, actorId, 'failed', `unknown agent type: ${agentType}`)
      return { status: 'failed', output: '' }
    }

    const transcriptDir = join(this._actorRoot, sessionId, actorId)
    const transcriptPath = join(transcriptDir, 'transcript.md')
    try {
      await mkdir(transcriptDir, { recursive: true })
      await atomicWriteFile(transcriptPath, `# Actor ${actorId} (${agentType})\n\n${task || ''}\n\n`, 'utf-8')
    } catch (err) {
      const message = `transcript initialization failed: ${err.message}`
      await this._safeUpdateStatus(sessionId, actorId, 'failed', message)
      this._abortControllers.delete(this._actorKey(sessionId, actorId))
      return { status: 'failed', output: '', error: message }
    }

    let output = ''
    let status = 'completed'
    let errorMsg = null

    try {
      for await (const ev of this._runAgent({ prompt: task || '', agentDef, signal })) {
        if (this._isCancelled(sessionId, actorId)) {
          status = 'cancelled'
          errorMsg = 'cancelled mid-run'
          break
        }
        if (ev.type === 'text_delta') {
          output += ev.data.text
          try {
            await appendFile(transcriptPath, ev.data.text, 'utf-8')
          } catch (err) {
            errorMsg = `transcript append failed: ${err.message}`
            status = 'failed'
            break
          }
        } else if (ev.type === 'agent_error') {
          errorMsg = ev.data.error
          status = 'failed'
          break
        } else if (ev.type === 'aborted') {
          errorMsg = ev.data?.reason || signal?.reason?.message || 'aborted'
          status = 'cancelled'
          break
        } else if (ev.type === 'agent_complete') {
          status = 'completed'
          break
        }
      }
    } catch (err) {
      errorMsg = err.message
      status = 'failed'
    }

    await this._safeUpdateStatus(sessionId, actorId, status, errorMsg || 'ok')
    this._abortControllers.delete(this._actorKey(sessionId, actorId))
    return { status, output, error: errorMsg, transcriptPath }
  }

  async listActive() {
    return this.registry.listActive()
  }

  async getStatus(sessionId, actorId) {
    return this.registry.get(sessionId, actorId)
  }

  async cancel(sessionId, actorId) {
    const actor = await this.registry.get(sessionId, actorId)
    if (!actor) return false
    const key = this._actorKey(sessionId, actorId)
    this._cancelSignals.set(key, true)
    const controller = this._abortControllers.get(key)
    if (controller && !controller.signal.aborted) {
      controller.abort(new Error('cancelled'))
    }
    await this._safeUpdateStatus(sessionId, actorId, 'cancelling')
    return true
  }

  _isCancelled(sessionId, actorId) {
    return this._cancelSignals.get(this._actorKey(sessionId, actorId)) === true
  }

  _actorKey(sessionId, actorId) {
    return `${sessionId}:${actorId}`
  }

  async waitForIdle() {
    const tasks = [...this._backgroundTasks]
    if (tasks.length) await Promise.allSettled(tasks)
  }

  async _safeUpdateStatus(sessionId, actorId, status, result = null) {
    if (this._closed) return false
    try {
      await this.registry.updateStatus(sessionId, actorId, status, result)
      return true
    } catch {
      return false
    }
  }

  async _safeUpdateTurn(sessionId, actorId) {
    if (this._closed) return false
    try {
      await this.registry.updateTurn(sessionId, actorId)
      return true
    } catch {
      return false
    }
  }

  close() {
    for (const controller of this._abortControllers.values()) {
      if (!controller.signal.aborted) controller.abort(new Error('manager closed'))
    }
    this._closed = true
    try { this.registry.close() } catch {}
  }
}
