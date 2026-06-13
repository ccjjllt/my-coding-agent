import { describe, it } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import Database from 'better-sqlite3'
import { MigrationRunner } from './MigrationRunner.mjs'

async function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'migration-runner-test-'))
  try {
    return await fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('MigrationRunner', () => {
  it('applies sql migrations once and records them transactionally', async () => withTempDir(async (dir) => {
    const migrationsDir = join(dir, 'migrations')
    mkdirSync(migrationsDir)
    writeFileSync(join(migrationsDir, '001_create_items.sql'), 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);')
    writeFileSync(join(migrationsDir, '002_seed_items.sql'), "INSERT INTO items (name) VALUES ('alpha');")

    const dbPath = join(dir, 'state.db')
    const runner = new MigrationRunner({ dbPath, migrationsDir }).init()
    try {
      await runner.run()
      await runner.run()
    } finally {
      runner.close()
    }

    const db = new Database(dbPath)
    try {
      assert.deepEqual(db.prepare('SELECT name FROM items').all(), [{ name: 'alpha' }])
      assert.deepEqual(
        db.prepare('SELECT name FROM _migrations ORDER BY id').all().map(row => row.name),
        ['001_create_items', '002_seed_items']
      )
    } finally {
      db.close()
    }
  }))

  it('keeps missing migration directories compatible', async () => withTempDir(async (dir) => {
    const runner = new MigrationRunner({
      dbPath: join(dir, 'state.db'),
      migrationsDir: join(dir, 'missing-migrations'),
    }).init()
    try {
      await runner.run()
      assert.deepEqual(runner._getApplied(), [])
    } finally {
      runner.close()
    }
  }))

  it('fails explicitly when the migrations path is not a directory', async () => withTempDir(async (dir) => {
    const migrationsPath = join(dir, 'migrations-file')
    writeFileSync(migrationsPath, 'not a directory')

    const runner = new MigrationRunner({ dbPath: join(dir, 'state.db'), migrationsDir: migrationsPath }).init()
    try {
      await assert.rejects(
        () => runner.run(),
        /Failed to list migrations directory .*migrations-file/
      )
    } finally {
      runner.close()
    }
  }))

  it('fails explicitly when reading applied migration state fails', async () => withTempDir(async (dir) => {
    const runner = new MigrationRunner({ dbPath: join(dir, 'state.db'), migrationsDir: join(dir, 'missing') }).init()
    try {
      runner.db.exec('DROP TABLE _migrations')
      assert.throws(
        () => runner._getApplied(),
        /Failed to read applied migrations from .*state\.db/
      )
    } finally {
      runner.close()
    }
  }))
})
