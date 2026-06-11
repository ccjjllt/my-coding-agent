import { join } from 'path'
import { mkdirSync } from 'fs'
import { ActorRegistry } from './ActorRegistry.mjs'

export class SpawnManager {
  constructor(dataDir) {
    this.dataDir = dataDir
    mkdirSync(dataDir, { recursive: true })
    this.registry = new ActorRegistry(join(dataDir, 'actors'))
    this._cancelSignals = new Map()
  }

  async spawn({ sessionId, agentType, task, description, contextMode = 'none', background = false }) {
    const mode = background ? 'background' : 'foreground'
    const actor = await this.registry.register({
      sessionId,
      agent: agentType,
      description,
      mode,
      contextMode,
      background,
    })

    await this.registry.updateStatus(sessionId, actor.actorId, 'running')

    if (background) {
      this._runBackground(sessionId, actor.actorId, { agentType, task, contextMode }).catch(err => {
        this.registry.updateStatus(sessionId, actor.actorId, 'failed', err.message)
      })
    }

    return {
      actorId: actor.actorId,
      sessionId,
      status: 'running',
    }
  }

  async _runBackground(sessionId, actorId, { agentType, task, contextMode }) {
    await this.registry.updateTurn(sessionId, actorId)

    if (this._isCancelled(sessionId, actorId)) {
      await this.registry.updateStatus(sessionId, actorId, 'cancelled', 'Cancelled before execution')
      return
    }

    await new Promise(resolve => setTimeout(resolve, 10))

    await this.registry.updateStatus(sessionId, actorId, 'idle', 'Task completed')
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

    await new Promise(resolve => setTimeout(resolve, 10))

    await this.registry.updateStatus(sessionId, actorId, 'cancelled', 'Cancelled by user')
    return true
  }

  _isCancelled(sessionId, actorId) {
    return this._cancelSignals.get(`${sessionId}:${actorId}`) === true
  }

  close() {
    this.registry.close()
  }
}