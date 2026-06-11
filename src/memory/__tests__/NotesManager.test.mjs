import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { NotesManager } from '../NotesManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('NotesManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'notes-test-'))
    manager = new NotesManager(tempDir)
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('writes note', async () => {
    const sessionId = 'ses_test1'
    await manager.write(sessionId, 'First note')
    
    const content = await manager.read(sessionId)
    assert.ok(content.includes('First note'))
  })

  it('appends notes', async () => {
    const sessionId = 'ses_test2'
    await manager.write(sessionId, 'Note 1')
    await manager.write(sessionId, 'Note 2')
    
    const content = await manager.read(sessionId)
    assert.ok(content.includes('Note 1'))
    assert.ok(content.includes('Note 2'))
  })

  it('clears notes', async () => {
    const sessionId = 'ses_test3'
    await manager.write(sessionId, 'To be cleared')
    await manager.clear(sessionId)
    
    const content = await manager.read(sessionId)
    assert.equal(content, '')
  })

  it('returns empty string for non-existent notes', async () => {
    const content = await manager.read('ses_nonexistent')
    assert.equal(content, '')
  })
})
