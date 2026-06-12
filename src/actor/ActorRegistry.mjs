import { join } from 'path'
import { mkdirSync } from 'fs'
import { ActorStore } from './ActorStore.mjs'

export class ActorRegistry {
  constructor(dataDir) {
    mkdirSync(dataDir, { recursive: true })
    this.store = new ActorStore(join(dataDir, 'actors.db'))
    this._allocated = new Map()
  }

  async register({ sessionId, agent, description, mode, contextMode = 'none', background = false, tools = null, parentActorId = null }) {
    const actorId = await this.allocateActorId(sessionId, agent)
    return this.store.register({
      sessionId,
      actorId,
      mode,
      parentActorId,
      agent,
      description,
      contextMode,
      background,
      tools,
    })
  }

  async allocateActorId(sessionId, agent) {
    const prefix = agent || 'actor'
    const key = `${sessionId}:${prefix}`

    const existing = this.store.listBySession(sessionId)
    const existingIds = existing.map(a => a.actorId).filter(id => id.startsWith(prefix + '-'))
    const allocated = this._allocated.get(key) || []

    let maxNum = 0
    for (const id of [...existingIds, ...allocated]) {
      const num = parseInt(id.slice(prefix.length + 1), 10)
      if (!isNaN(num) && num > maxNum) maxNum = num
    }
    const nextNum = maxNum + 1
    const newId = `${prefix}-${nextNum}`
    allocated.push(newId)
    this._allocated.set(key, allocated)
    return newId
  }

  async get(sessionId, actorId) {
    return this.store.get(sessionId, actorId)
  }

  async updateStatus(sessionId, actorId, status, result = null) {
    this.store.updateStatus(sessionId, actorId, status, result)
  }

  async updateTurn(sessionId, actorId) {
    this.store.incrementTurnCount(sessionId, actorId)
  }

  async listBySession(sessionId) {
    return this.store.listBySession(sessionId)
  }

  async listActive() {
    return this.store.listActive()
  }

  async listByParent(sessionId, parentActorId) {
    const all = this.store.listBySession(sessionId)
    return all.filter(a => a.parentActorId === parentActorId)
  }

  async renderForAgent(sessionId) {
    const actors = await this.store.listBySession(sessionId)
    if (actors.length === 0) return 'No actors registered for this session.'

    const lines = []
    for (const actor of actors) {
      const status = actor.status
      const bg = actor.background ? ' [background]' : ''
      const desc = actor.description ? ` — ${actor.description}` : ''
      lines.push(`- ${actor.agent || 'unknown'} (${actor.actorId}): ${status}${bg}${desc}`)
    }
    return lines.join('\n')
  }

  close() {
    this.store.close()
  }
}
