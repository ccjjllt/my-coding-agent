import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { CheckpointManager } from '../CheckpointManager.mjs'
import { NotesManager } from '../NotesManager.mjs'
import { TaskProgressManager } from '../TaskProgressManager.mjs'
import { mkdtempSync, rmSync, mkdirSync } from 'fs'
import { readdir } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Memory System Integration', () => {
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mem-integration-'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full memory flow: FTS → checkpoint → notes → task progress', async () => {
    const baseDir = join(tempDir, '.claude', 'memory')
    mkdirSync(baseDir, { recursive: true })
    
    // 1. Create memories with FTS
    const store = new MemoryStore(join(baseDir, 'memories.db'))
    store.create({ category: 'fact', content: 'Uses TypeScript', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'preference', content: 'Prefers functional style', projectHash: null, sessionId: 's1' })
    
    const ftsResults = store.ftsSearch('TypeScript')
    assert.ok(ftsResults.length >= 1)
    store.close()

    // 2. Save checkpoint
    const checkpointMgr = new CheckpointManager(baseDir)
    await checkpointMgr.save('ses_1', {
      activeIntent: 'Building memory system',
      taskTree: '- T1: FTS5 (done)\n- T2: Checkpoint (pending)',
    })
    
    const checkpoint = await checkpointMgr.load('ses_1')
    assert.ok(checkpoint.includes('Building memory system'))

    // 3. Write notes
    const notesMgr = new NotesManager(baseDir)
    await notesMgr.write('ses_1', 'Remember to test edge cases')
    await notesMgr.write('ses_1', 'FTS5 needs Chinese tokenizer')
    
    const notes = await notesMgr.read('ses_1')
    assert.ok(notes.includes('Remember to test edge cases'))
    assert.ok(notes.includes('FTS5 needs Chinese tokenizer'))

    // 4. Track task progress
    const progressMgr = new TaskProgressManager(baseDir)
    await progressMgr.create('ses_1', 'T1', 'Implement FTS5')
    await progressMgr.updateStatus('ses_1', 'T1', 'in_progress')
    await progressMgr.addStep('ses_1', 'T1', 'Created FTS5 table')
    
    const progress = await progressMgr.read('ses_1', 'T1')
    assert.ok(progress.includes('Status: in_progress'))
    assert.ok(progress.includes('Created FTS5 table'))
  })

  it('keeps durable markdown files complete across repeated overwrites', async () => {
    const baseDir = join(tempDir, '.claude', 'memory-overwrite')
    mkdirSync(baseDir, { recursive: true })

    const checkpointMgr = new CheckpointManager(baseDir)
    await checkpointMgr.save('ses_repeat', { activeIntent: 'old checkpoint' })
    await checkpointMgr.save('ses_repeat', {
      activeIntent: 'new checkpoint',
      nextAction: 'continue safely',
    })
    const checkpoint = await checkpointMgr.load('ses_repeat')
    assert.ok(checkpoint.includes('new checkpoint'))
    assert.ok(checkpoint.includes('continue safely'))
    assert.ok(!checkpoint.includes('old checkpoint'))

    const notesMgr = new NotesManager(baseDir)
    await notesMgr.write('ses_repeat', 'note one')
    await notesMgr.write('ses_repeat', 'note two')
    const notes = await notesMgr.read('ses_repeat')
    assert.equal(notes, 'note one\n\nnote two')

    const progressMgr = new TaskProgressManager(baseDir)
    await progressMgr.create('ses_repeat', 'T1', 'Implement durable writes')
    await progressMgr.updateStatus('ses_repeat', 'T1', 'in_progress')
    await progressMgr.addStep('ses_repeat', 'T1', 'atomic rename complete')
    const progress = await progressMgr.read('ses_repeat', 'T1')
    assert.ok(progress.includes('Status: in_progress'))
    assert.ok(progress.includes('atomic rename complete'))

    const sessionFiles = await readdir(join(baseDir, 'sessions', 'ses_repeat'))
    assert.ok(sessionFiles.every(name => !name.endsWith('.tmp')), 'session directory should not contain temp files')
  })
})
