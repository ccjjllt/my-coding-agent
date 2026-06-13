// ============================================================
// Storage 鈥?瀛樺偍鎶借薄灞?// JSON + SQLite 缁熶竴鎺ュ彛
// ============================================================

import { readFile, mkdir } from 'fs/promises'
import { existsSync, mkdirSync as fsMkdirSync } from 'fs'
import { join, dirname } from 'path'
import Database from 'better-sqlite3'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

export class JSONStorage {
  constructor(filePath) {
    this.filePath = filePath
    this.data = {}
  }

  async load() {
    try {
      if (existsSync(this.filePath)) {
        const content = await readFile(this.filePath, 'utf-8')
        this.data = JSON.parse(content)
      }
    } catch { this.data = {} }
    return this.data
  }

  async save() {
    await mkdir(dirname(this.filePath), { recursive: true })
    await atomicWriteFile(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8')
  }

  get(key, defaultValue) {
    return key.split('.').reduce((obj, k) => obj?.[k], this.data) ?? defaultValue
  }

  set(key, value) {
    const keys = key.split('.')
    let obj = this.data
    for (let i = 0; i < keys.length - 1; i++) {
      if (!obj[keys[i]] || typeof obj[keys[i]] !== 'object') obj[keys[i]] = {}
      obj = obj[keys[i]]
    }
    obj[keys[keys.length - 1]] = value
    return this
  }

  delete(key) {
    const keys = key.split('.')
    let obj = this.data
    for (let i = 0; i < keys.length - 1; i++) {
      if (!obj[keys[i]]) return false
      obj = obj[keys[i]]
    }
    delete obj[keys[keys.length - 1]]
    return true
  }

  has(key) {
    return this.get(key) !== undefined
  }

  keys() {
    return Object.keys(this.data)
  }

  clear() {
    this.data = {}
  }
}

export class SQLiteStorage {
  constructor(dbPath) {
    this.dbPath = dbPath
    this.db = null
  }

  init() {
    mkdirSync(dirname(this.dbPath), { recursive: true })
    this.db = new Database(this.dbPath)
    this.db.pragma('journal_mode = WAL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `)
    return this
  }

  get(key) {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key)
    return row ? JSON.parse(row.value) : undefined
  }

  set(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)').run(key, JSON.stringify(value), Date.now())
  }

  delete(key) {
    this.db.prepare('DELETE FROM kv WHERE key = ?').run(key)
  }

  has(key) {
    return this.db.prepare('SELECT 1 FROM kv WHERE key = ?').get(key) !== undefined
  }

  keys() {
    return this.db.prepare('SELECT key FROM kv').all().map(r => r.key)
  }

  close() {
    if (this.db) { this.db.close(); this.db = null }
  }
}

function mkdirSync(dir) {
  try { fsMkdirSync(dir, { recursive: true }) } catch {}
}
