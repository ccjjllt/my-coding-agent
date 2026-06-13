// ============================================================
// Sync 鈥?鐘舵€佸悓姝ョ郴缁?// 璺ㄧ粍浠剁姸鎬佸悓姝?// ============================================================

import { EventEmitter } from 'events'

export class SyncManager extends EventEmitter {
  constructor() {
    super()
    this._channels = new Map()
    this._state = new Map()
  }

  createChannel(name) {
    if (this._channels.has(name)) return this._channels.get(name)
    const channel = new SyncChannel(name, this)
    this._channels.set(name, channel)
    return channel
  }

  getChannel(name) {
    return this._channels.get(name) || null
  }

  setState(key, value) {
    const old = this._state.get(key)
    this._state.set(key, value)
    if (old !== value) {
      this.emit('state:change', { key, value, old })
      this.emit(`state:${key}`, { value, old })
    }
  }

  getState(key) {
    return this._state.get(key)
  }

  deleteState(key) {
    this._state.delete(key)
    this.emit('state:delete', { key })
  }
}

class SyncChannel extends EventEmitter {
  constructor(name, manager) {
    super()
    this.name = name
    this._manager = manager
  }

  publish(data) {
    this._manager.emit(`channel:${this.name}`, data)
    this.emit('message', data)
  }

  subscribe(handler) {
    this._manager.on(`channel:${this.name}`, handler)
    return () => this._manager.off(`channel:${this.name}`, handler)
  }
}

const _instance = new SyncManager()
export function getSyncManager() { return _instance }
