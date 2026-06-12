// ============================================================
// SpawnManager - background/foreground sub-agent runner.
// Persists actor lifecycle in ActorRegistry, streams transcript to disk,
// and lets the orchestrator inspect / cancel them.
//
// When no LLM provider is configured (no API key in env), spawn() returns
// quickly with a synthetic "idle" status so that tests and CI without
// network keys still pass. Pass `forceRun=true` to override.
// ============================================================

import { join } from 'path'
import { mkdir, writeFile, appendFile } from 'fs/promises'
import { mkdirSync } from 'fs'

import { ActorRegistry } from './ActorRegistry.mjs'
import { getBuiltInAgent } from '../agents/builtInAgents.mjs'
import { runAgent } from '../agents/runAgent.mjs'
import { findConfiguredProvider } from '../services/providers.mjs'

export class SpawnManager {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir
    mkdirSync(dataDir, { recursive: true })
    this.registry = new ActorRegistry(join(dataDir, 'actors'))
    this._cancelSignals = new Map()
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

    await this.registry.updateStatus(sessionId, actor.actorId, 'running')

    const shouldActuallyRun = this._forceRun || forceRun || !!findConfiguredProvider()
    if (!shouldActuallyRun) {
      // No provider configured - keep the legacy "fast no-op" semantics
      // so tests and offline CI keep working.
      await this.registry.updateStatus(sessionId, actor.actorId, 'idle', 'no provider configured; stub run')
      return { actorId: actor.actorId, sessionId, status: 'idle', output: '' }
    }

    const runCtx = { sessionId, actorId: actor.actorId, agentType, task, contextMode }
    if (background) {
      this._runOnce(runCtx).catch(err => {
        this.registry.updateStatus(sessionId, actor.actorId, 'failed', err.message)
      })
      return { actorId: actor.actorId, sessionId, status: 'running' }
    }

    const result = await this._runOnce(runCtx)
    return { actorId: actor.actorId, sessionId, status: result.status, output: result.output }
  }

  async _runOnce({ sessionId, actorId, agentType, task }) {
    await this.registry.updateTurn(sessionId, actorId)

    if (this._isCancelled(sessionId, actorId)) {
      await this.registry.updateStatus(sessionId, actorId, 'cancelled', 'Cancelled before execution')
      return { status: 'cancelled', output: '' }
    }

    const agentDef = getBuiltInAgent(agentType) || getBuiltInAgent('general-purpose')
    if (!agentDef) {
      await this.registry.updateStatus(sessionId, actorId, 'failed', `unknown agent type: ${agentType}`)
      return { status: 'failed', output: '' }
    }

    const transcriptDir = join(this._actorRoot, sessionId, actorId)
    try { await mkdir(transcriptDir, { recursive: true }) } catch {}
    const transcriptPath = join(transcriptDir, 'transcript.md')
    try { await writeFile(transcriptPath, `# Actor ${actorId} (${agentType})\n\n${task || ''}\n\n`, 'utf-8') } catch {}

    let output = ''
    let status = 'idle'
    let errorMsg = null

    try {
      for await (const ev of this._runAgent({ prompt: task || '', agentDef })) {
        if (this._isCancelled(sessionId, actorId)) {
          status = 'cancelled'
          errorMsg = 'cancelled mid-run'
          break
        }
        if (ev.type === 'text_delta') {
          output += ev.data.text
          try { await appendFile(transcriptPath, ev.data.text, 'utf-8') } catch {}
        } else if (ev.type === 'agent_error') {
          errorMsg = ev.data.error
          status = 'failed'
        }
      }
    } catch (err) {
      errorMsg = err.message
      status = 'failed'
    }

    await this.registry.updateStatus(sessionId, actorId, status, errorMsg || 'ok')
    return { status, output, transcriptPath }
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
    this._cancelSignals.set(`${sessionId}:${actorId}`, true)
    await this.registry.updateStatus(sessionId, actorId, 'cancelling')
    return true
  }

  _isCancelled(sessionId, actorId) {
    return this._cancelSignals.get(`${sessionId}:${actorId}`) === true
  }

  close() {
    try { this.registry.close() } catch {}
  }
}