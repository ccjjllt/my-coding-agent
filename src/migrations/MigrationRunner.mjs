import { readFile, readdir } from 'fs/promises'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import Database from 'better-sqlite3'

const moduleDir = dirname(fileURLToPath(import.meta.url))

function isMissingPath(err) {
  return err?.code === 'ENOENT'
}

export class MigrationRunner {
  constructor(options = {}) {
    this.dbPath = options.dbPath
    this.migrationsDir = options.migrationsDir || join(moduleDir, 'migrations')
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
    if (!this.db) throw new Error('MigrationRunner must be initialized before run()')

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
    if (!this.db) throw new Error('MigrationRunner must be initialized before reading applied migrations')

    try {
      return this.db.prepare('SELECT name FROM _migrations ORDER BY id').all().map(r => r.name)
    } catch (err) {
      throw new Error(`Failed to read applied migrations from ${this.dbPath}: ${err.message}`, { cause: err })
    }
  }

  async _getAvailable() {
    let entries
    try {
      entries = await readdir(this.migrationsDir, { withFileTypes: true })
    } catch (err) {
      if (isMissingPath(err)) return []
      throw new Error(`Failed to list migrations directory ${this.migrationsDir}: ${err.message}`, { cause: err })
    }

    const files = entries
      .filter(entry => entry.isFile() && entry.name.endsWith('.sql'))
      .map(entry => entry.name)
      .sort()

    const migrations = []
    for (const file of files) {
      const filepath = join(this.migrationsDir, file)
      try {
        migrations.push({
          name: file.slice(0, -'.sql'.length),
          sql: await readFile(filepath, 'utf-8'),
        })
      } catch (err) {
        throw new Error(`Failed to read migration file ${filepath}: ${err.message}`, { cause: err })
      }
    }

    return migrations
  }

  close() {
    if (this.db) {
      this.db.close()
      this.db = null
    }
  }
}
