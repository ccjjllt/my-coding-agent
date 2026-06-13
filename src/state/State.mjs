// ============================================================
// State 鈥?鍏ㄥ眬鐘舵€佺鐞?// ============================================================

import { EventEmitter } from 'events'

export class GlobalState extends EventEmitter {
  constructor() {
    super()
    this._state = {}
    this._history = []
    this._maxHistory = 100
  }

  get(key, defaultValue) {
    return key.split('.').reduce((obj, k) => obj?.[k], this._state) ?? defaultValue
  }

  set(key, value) {
    const old = this.get(key)
    const keys = key.split('.')
    let obj = this._state
    for (let i = 0; i < keys.length - 1; i++) {
      if (!obj[keys[i]] || typeof obj[keys[i]] !== 'object') obj[keys[i]] = {}
      obj = obj[keys[i]]
    }
    obj[keys[keys.length - 1]] = value

    this._history.push({ key, old, value, timestamp: Date.now() })
    if (this._history.length > this._maxHistory) this._history.shift()

    if (old !== value) {
      this.emit('change', { key, value, old })
      this.emit(`change:${key}`, { value, old })
    }
  }

  delete(key) {
    const old = this.get(key)
    const keys = key.split('.')
    let obj = this._state
    for (let i = 0; i < keys.length - 1; i++) {
      if (!obj[keys[i]]) return
      obj = obj[keys[i]]
    }
    delete obj[keys[keys.length - 1]]
    this.emit('delete', { key, old })
  }

  has(key) {
    return this.get(key) !== undefined
  }

  getAll() {
    return { ...this._state }
  }

  getHistory() {
    return [...this._history]
  }

  clearHistory() {
    this._history = []
  }

  reset() {
    this._state = {}
    this.emit('reset')
  }
}

const _instance = new GlobalState()
export function getGlobalState() { return _instance }
