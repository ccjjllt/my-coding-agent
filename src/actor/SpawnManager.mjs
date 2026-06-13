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

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled'])

function truncate(value, max) {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}...` : text
}

function wrapActorStatusError(sessionId, actorId, status, err) {
  const wrapped = new Error(`Failed to persist actor ${actorId} status "${status}" for session ${sessionId}: ${err.message}`)
  wrapped.cause = err
  wrapped.sessionId = sessionId
  wrapped.actorId = actorId
  wrapped.status = status
  if (err?.code) wrapped.code = err.code
  return wrapped
}

function wrapActorTurnError(sessionId, actorId, err) {
  const wrapped = new Error(`Failed to persist actor ${actorId} turn start for session ${sessionId}: ${err.message}`)
  wrapped.cause = err
  wrapped.sessionId = sessionId
  wrapped.actorId = actorId
  if (err?.code) wrapped.code = err.code
  return wrapped
}

export class SpawnManager {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir
    mkdirSync(dataDir, { recursive: true })
    this.registry = new ActorRegistry(join(dataDir, 'actors'))
    this._abortControllers = new Map()
    this._backgroundTasks = new Set()
    this._closed = false
    this._runAgent = options.runAgent || runAgent
    this._actorRoot = options.actorRoot || join(dataDir, 'actors-transcripts')
    this._forceRun = !!options.forceRun
  }

  async spawn({
    sessionId,
    agentType,
    task,
    description,
    contextMode = 'none',
    background = false,
    parentActorId = null,
    forceRun = false,
    cwd,
    parentMessages = [],
    parentModel,
    provider,
    providerKey,
    runtimeConfig,
    permissionCtx,
    agentDef = null,
  }) {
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
      const persistenceError = await this._persistTerminalStatus(sessionId, actor.actorId, 'failed', message).catch(err => err)
      if (persistenceError) {
        return { actorId: actor.actorId, sessionId, status: 'failed', output: '', error: persistenceError.message, statusPersistenceError: true }
      }
      return { actorId: actor.actorId, sessionId, status: 'failed', output: '', error: message }
    }

    const key = this._actorKey(sessionId, actor.actorId)
    const abortController = new AbortController()
    this._abortControllers.set(key, abortController)

    const runCtx = {
      sessionId,
      actorId: actor.actorId,
      agentType,
      task,
      contextMode,
      signal: abortController.signal,
      cwd,
      parentMessages,
      parentModel,
      provider,
      providerKey,
      runtimeConfig,
      permissionCtx,
      agentDef,
    }
    if (background) {
      const taskPromise = this._runOnce(runCtx)
        .catch(err => this._safeUpdateStatus(sessionId, actor.actorId, 'failed', err.message))
        .finally(() => this._backgroundTasks.delete(taskPromise))
      this._backgroundTasks.add(taskPromise)
      return { actorId: actor.actorId, sessionId, status: 'running' }
    }

    const result = await this._runOnce(runCtx)
    return {
      actorId: actor.actorId,
      sessionId,
      status: result.status,
      output: result.output,
      error: result.error,
      statusPersistenceError: !!result.statusPersistenceError,
      turnPersistenceError: !!result.turnPersistenceError,
    }
  }

  async _runOnce(params) {
    const { sessionId, actorId } = params
    try {
      return await this._runOnceInner(params)
    } finally {
      this._abortControllers.delete(this._actorKey(sessionId, actorId))
    }
  }

  async _runOnceInner({ sessionId, actorId, agentType, task, signal, cwd, parentMessages, parentModel, provider, providerKey, runtimeConfig, permissionCtx, agentDef = null }) {
    const turnPersistenceError = await this._persistTurnStart(sessionId, actorId).catch(err => err)
    if (turnPersistenceError) {
      const statusError = await this._persistTerminalStatus(sessionId, actorId, 'failed', turnPersistenceError.message).catch(err => err)
      if (statusError) return { status: 'failed', output: '', error: statusError.message, statusPersistenceError: true, turnPersistenceError: true }
      return { status: 'failed', output: '', error: turnPersistenceError.message, turnPersistenceError: true }
    }

    if (this._isCancelled(sessionId, actorId)) {
      const persistenceError = await this._persistTerminalStatus(sessionId, actorId, 'cancelled', 'Cancelled before execution').catch(err => err)
      if (persistenceError) return { status: 'failed', output: '', error: persistenceError.message, statusPersistenceError: true }
      return { status: 'cancelled', output: '' }
    }

    const resolvedAgentDef = agentDef || getBuiltInAgent(agentType) || getBuiltInAgent('general-purpose')
    if (!resolvedAgentDef) {
      const message = `unknown agent type: ${agentType}`
      const persistenceError = await this._persistTerminalStatus(sessionId, actorId, 'failed', message).catch(err => err)
      if (persistenceError) return { status: 'failed', output: '', error: persistenceError.message, statusPersistenceError: true }
      return { status: 'failed', output: '' }
    }

    const transcriptDir = join(this._actorRoot, sessionId, actorId)
    const transcriptPath = join(transcriptDir, 'transcript.md')
    try {
      await mkdir(transcriptDir, { recursive: true })
      await atomicWriteFile(transcriptPath, `# Actor ${actorId} (${agentType})\n\n${task || ''}\n\n`, 'utf-8')
    } catch (err) {
      const message = `transcript initialization failed: ${err.message}`
      const persistenceError = await this._persistTerminalStatus(sessionId, actorId, 'failed', message).catch(err => err)
      if (persistenceError) return { status: 'failed', output: '', error: persistenceError.message, statusPersistenceError: true }
      return { status: 'failed', output: '', error: message }
    }

    let output = ''
    let status = 'completed'
    let errorMsg = null
    const appendTranscript = async content => {
      try {
        await appendFile(transcriptPath, content, 'utf-8')
      } catch (err) {
        throw new Error(`transcript append failed: ${err.message}`)
      }
    }

    try {
      for await (const ev of this._runAgent({
        prompt: task || '',
        agentDef: resolvedAgentDef,
        signal,
        cwd: cwd || process.cwd(),
        parentMessages: parentMessages || [],
        parentModel,
        provider,
        providerKey,
        config: runtimeConfig,
        permissionCtx,
      })) {
        if (this._isCancelled(sessionId, actorId)) {
          status = 'cancelled'
          errorMsg = 'cancelled mid-run'
          break
        }
        if (ev.type === 'text_delta') {
          output += ev.data.text
          await appendTranscript(ev.data.text)
        } else if (ev.type === 'tool_use_start') {
          await appendTranscript(`\n\n[tool_use: ${ev.data?.name || ''}]\n`)
        } else if (ev.type === 'tool_result') {
          const text = (ev.data?.output || ev.data?.result || '').toString()
          await appendTranscript(`\n[tool_result] ${truncate(text, 800)}\n`)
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

    const persistenceError = await this._persistTerminalStatus(sessionId, actorId, status, errorMsg || 'ok').catch(err => err)
    if (persistenceError) {
      return { status: 'failed', output, error: persistenceError.message, transcriptPath, statusPersistenceError: true }
    }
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
    if (TERMINAL_STATUSES.has(actor.status)) return false
    const key = this._actorKey(sessionId, actorId)
    const controller = this._abortControllers.get(key)
    if (!controller) return false
    if (!controller.signal.aborted) controller.abort(new Error('cancelled'))
    await this._safeUpdateStatus(sessionId, actorId, 'cancelling')
    return true
  }

  _isCancelled(sessionId, actorId) {
    return this._abortControllers.get(this._actorKey(sessionId, actorId))?.signal.aborted === true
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

  async _persistTerminalStatus(sessionId, actorId, status, result = null) {
    if (this._closed) {
      throw wrapActorStatusError(sessionId, actorId, status, new Error('manager closed'))
    }
    try {
      await this.registry.updateStatus(sessionId, actorId, status, result)
    } catch (err) {
      throw wrapActorStatusError(sessionId, actorId, status, err)
    }
  }

  async _persistTurnStart(sessionId, actorId) {
    if (this._closed) throw wrapActorTurnError(sessionId, actorId, new Error('manager closed'))
    try {
      await this.registry.updateTurn(sessionId, actorId)
    } catch (err) {
      throw wrapActorTurnError(sessionId, actorId, err)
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
