import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { JSONStorage, SQLiteStorage } from './Storage.mjs'

describe('JSONStorage', () => {
  let dir
  before(() => { dir = mkdtempSync(join(tmpdir(), 'jsonstore-')) })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('load returns empty object when file does not exist', async () => {
    const s = new JSONStorage(join(dir, 'nope.json'))
    const data = await s.load()
    assert.deepEqual(data, {})
  })

  it('persists and reloads nested keys', async () => {
    const path = join(dir, 'data.json')
    const s = new JSONStorage(path)
    await s.load()
    s.set('a.b.c', 42)
    s.set('flat', 'x')
    await s.save()
    assert.ok(existsSync(path))

    const s2 = new JSONStorage(path)
    await s2.load()
    assert.equal(s2.get('a.b.c'), 42)
    assert.equal(s2.get('flat'), 'x')
  })

  it('rejects non-object JSON content (arrays/scalars)', async () => {
    const path = join(dir, 'bad.json')
    writeFileSync(path, '[1,2,3]', 'utf-8')
    const s = new JSONStorage(path)
    await assert.rejects(() => s.load(), /must contain an object/)
  })

  it('refuses to save after a corrupt load (protects user data)', async () => {
    const path = join(dir, 'corrupt.json')
    writeFileSync(path, '{not valid json', 'utf-8')
    const s = new JSONStorage(path)
    await assert.rejects(() => s.load(), /Failed to parse JSON/)
    await assert.rejects(() => s.save(), /Refusing to overwrite/)
  })

  it('has/delete/keys/clear operate on in-memory data', async () => {
    const s = new JSONStorage(join(dir, 'mem.json'))
    await s.load()
    s.set('k', 1)
    assert.equal(s.has('k'), true)
    assert.equal(s.delete('k'), true)
    assert.equal(s.has('k'), false)
    s.set('a', 1); s.set('b', 2)
    assert.deepEqual(s.keys().sort(), ['a', 'b'])
    s.clear()
    assert.equal(s.keys().length, 0)
  })
})

describe('SQLiteStorage', () => {
  let dir
  before(() => { dir = mkdtempSync(join(tmpdir(), 'sqlitestore-')) })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('stores and retrieves JSON-serializable values', () => {
    const path = join(dir, 'kv.db')
    const s = new SQLiteStorage(path).init()
    try {
      s.set('num', 42)
      s.set('str', 'hello')
      s.set('obj', { a: 1, b: [2, 3] })
      assert.equal(s.get('num'), 42)
      assert.equal(s.get('str'), 'hello')
      assert.deepEqual(s.get('obj'), { a: 1, b: [2, 3] })
      assert.equal(s.has('num'), true)
      assert.equal(s.has('missing'), false)
    } finally {
      s.close()
    }
  })

  it('overwrites existing keys on set', () => {
    const s = new SQLiteStorage(join(dir, 'ow.db')).init()
    try {
      s.set('k', 1)
      s.set('k', 2)
      assert.equal(s.get('k'), 2)
    } finally {
      s.close()
    }
  })

  it('delete removes keys', () => {
    const s = new SQLiteStorage(join(dir, 'del.db')).init()
    try {
      s.set('k', 1)
      s.delete('k')
      assert.equal(s.has('k'), false)
      assert.equal(s.get('k'), undefined)
    } finally {
      s.close()
    }
  })

  it('keys lists all stored keys', () => {
    const s = new SQLiteStorage(join(dir, 'keys.db')).init()
    try {
      s.set('a', 1); s.set('b', 2); s.set('c', 3)
      assert.deepEqual(s.keys().sort(), ['a', 'b', 'c'])
    } finally {
      s.close()
    }
  })

  it('persists across close/reopen', () => {
    const path = join(dir, 'persist.db')
    const s1 = new SQLiteStorage(path).init()
    s1.set('durable', 'value')
    s1.close()
    const s2 = new SQLiteStorage(path).init()
    try {
      assert.equal(s2.get('durable'), 'value')
    } finally {
      s2.close()
    }
  })

  it('throws a clear error on corrupt JSON value', () => {
    // 直接写入非法 JSON 到 value 列，验证 _parseValue 抛清晰错误
    const path = join(dir, 'corrupt.db')
    const s = new SQLiteStorage(path).init()
    try {
      s.db.prepare('INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)').run('bad', '{not json', Date.now())
      assert.throws(() => s.get('bad'), /Failed to parse SQLite storage value for key "bad"/)
    } finally {
      s.close()
    }
  })

  it('close is idempotent', () => {
    const s = new SQLiteStorage(join(dir, 'idem.db')).init()
    s.close()
    s.close() // 不应抛错
  })
})
