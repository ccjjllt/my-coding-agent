import { join } from 'path'
import { mkdirSync } from 'fs'
import { TaskStore } from './TaskStore.mjs'

export class TaskRegistry {
  constructor(dir) {
    mkdirSync(dir, { recursive: true })
    this.store = new TaskStore(join(dir, 'tasks.db'))
  }

  async create({ sessionId, summary, parentId = null, owner = null }) {
    return this.store.create({ sessionId, summary, parentId, owner })
  }

  async get({ sessionId, id }) {
    return this.store.get({ sessionId, id })
  }

  async list({ sessionId, status, parentId } = {}) {
    const tasks = this.store.list({ sessionId, parentId })
    if (status) return tasks.filter(t => t.status === status)
    return tasks
  }

  async start({ sessionId, id, owner = null }) {
    return this.store.start({ sessionId, id, owner })
  }

  async block({ sessionId, id, detail = null }) {
    return this.store.block({ sessionId, id, detail })
  }

  async unblock({ sessionId, id }) {
    return this.store.unblock({ sessionId, id })
  }

  async done({ sessionId, id, eventSummary = null }) {
    return this.store.done({ sessionId, id, detail: eventSummary })
  }

  async abandon({ sessionId, id, eventSummary = null }) {
    return this.store.abandon({ sessionId, id, detail: eventSummary })
  }

  async rename({ sessionId, id, summary }) {
    return this.store.rename({ sessionId, id, summary })
  }

  async events({ sessionId, taskId }) {
    return this.store.events({ sessionId, taskId })
  }

  close() {
    this.store.close()
  }
}
