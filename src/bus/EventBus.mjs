// ============================================================
// EventBus 鈥?浜嬩欢鎬荤嚎绯荤粺
// 鍏ㄥ眬浜嬩欢鍙戝竷/璁㈤槄
// ============================================================

import { EventEmitter } from 'events'

export class EventBus extends EventEmitter {
  constructor() {
    super()
    this.setMaxListeners(100)
    this._eventLog = []
    this._maxLogSize = 1000
  }

  publish(event, data) {
    const entry = { event, data, timestamp: Date.now() }
    this._eventLog.push(entry)
    if (this._eventLog.length > this._maxLogSize) {
      this._eventLog.shift()
    }
    this.emit(event, data)
    return entry
  }

  subscribe(event, handler) {
    this.on(event, handler)
    return () => this.off(event, handler)
  }

  subscribeOnce(event, handler) {
    this.once(event, handler)
    return () => this.off(event, handler)
  }

  getEventLog(event) {
    if (event) {
      return this._eventLog.filter(e => e.event === event)
    }
    return [...this._eventLog]
  }

  clearLog() {
    this._eventLog = []
  }

  getListenerCount(event) {
    return this.listenerCount(event)
  }
}

const _instance = new EventBus()
export function getEventBus() { return _instance }
