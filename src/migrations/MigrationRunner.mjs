// ============================================================
// Migrations 鈥?鏁版嵁搴撹縼绉荤郴缁?// ============================================================

import { readFile, writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { existsSync } from 'fs'
import Database from 'better-sqlite3'

export class MigrationRunner {
  constructor(options = {}) {
    this.dbPath = options.dbPath
    this.migrationsDir = options.migrationsDir || join(__dirname, 'migrations')
    this.db = null
  }

  init() {
    this.db = new Database(this.dbPath)
    this.db.pragma('journal_mode = WAL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at INTEGER NOT NULL
      )
    `)
    return this
  }

  async run() {
    const applied = this._getApplied()
    const available = await this._getAvailable()

    for (const migration of available) {
      if (applied.includes(migration.name)) continue

      console.log(`[Migration] Applying: ${migration.name}`)
      this.db.transaction(() => {
        this.db.exec(migration.sql)
        this.db.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)').run(migration.name, Date.now())
      })()
    }
  }

  _getApplied() {
    try {
      return this.db.prepare('SELECT name FROM _migrations ORDER BY id').all().map(r => r.name)
    } catch {
      return []
    }
  }

  async _getAvailable() {
    try {
      const { readdirSync } = await import('fs')
      const files = readdirSync(this.migrationsDir).filter(f => f.endsWith('.sql')).sort()
      return Promise.all(files.map(async f => ({
        name: f.replace('.sql', ''),
        sql: await readFile(join(this.migrationsDir, f), 'utf-8'),
      })))
    } catch {
      return []
    }
  }

  close() {
    if (this.db) { this.db.close(); this.db = null }
  }
}
