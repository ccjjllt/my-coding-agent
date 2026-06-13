import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { ContextRebuilder } from '../ContextRebuilder.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { projectHash } from '../../memory/projectHash.mjs'

describe('ContextRebuilder', () => {
  let rebuilder
  let tempDir

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'rebuilder-test-'))
    
    // Create test files
    const memoryDir = join(tempDir, '.claude', 'memory', 'sessions', 'ses_1')
    await mkdir(memoryDir, { recursive: true })
    await writeFile(join(memoryDir, 'checkpoint.md'), '# Checkpoint\nActive: Test', 'utf-8')
    await writeFile(join(memoryDir, 'notes.md'), 'Note 1\nNote 2', 'utf-8')
    
    rebuilder = new ContextRebuilder(join(tempDir, '.claude', 'memory'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('rebuilds context from available sources', async () => {
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }
    const context = await rebuilder.rebuild('ses_1', model, [])
    
    assert.ok(context.includes('Session checkpoint') || context.includes('Checkpoint'))
  })

  it('handles missing checkpoint gracefully', async () => {
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }
    const context = await rebuilder.rebuild('ses_nonexistent', model, [])
    
    assert.ok(typeof context === 'string')
  })

  it('loads hash-scoped project memory for the current project', async () => {
    const hash = projectHash(tempDir)
    const projectDir = join(tempDir, '.claude', 'memory', 'projects', hash)
    await mkdir(projectDir, { recursive: true })
    await writeFile(join(projectDir, 'MEMORY.md'), 'Project uses hash-scoped durable memory.', 'utf-8')

    const scoped = new ContextRebuilder(join(tempDir, '.claude', 'memory'), { cwd: tempDir })
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }
    const context = await scoped.rebuild('ses_nonexistent', model, [])

    assert.ok(context.includes('Project memory'))
    assert.ok(context.includes('hash-scoped durable memory'))
  })

  it('keeps high-priority context under a tight large-memory budget', async () => {
    const sessionDir = join(tempDir, '.claude', 'memory', 'sessions', 'ses_pressure')
    const projectDir = join(tempDir, '.claude', 'memory', 'projects', projectHash(tempDir))
    const globalDir = join(tempDir, '.claude', 'memory', 'global')
    await mkdir(sessionDir, { recursive: true })
    await mkdir(projectDir, { recursive: true })
    await mkdir(globalDir, { recursive: true })

    await writeFile(join(sessionDir, 'checkpoint.md'), 'CRITICAL-CHECKPOINT\n' + 'checkpoint '.repeat(2000), 'utf-8')
    await writeFile(join(projectDir, 'MEMORY.md'), 'PROJECT-MEMORY\n' + 'project '.repeat(2000), 'utf-8')
    await writeFile(join(sessionDir, 'notes.md'), 'LOWER-PRIORITY-NOTES\n' + 'notes '.repeat(2000), 'utf-8')
    await writeFile(join(globalDir, 'MEMORY.md'), 'GLOBAL-MEMORY\n' + 'global '.repeat(2000), 'utf-8')

    const scoped = new ContextRebuilder(join(tempDir, '.claude', 'memory'), { cwd: tempDir })
    const context = await scoped.rebuild('ses_pressure', { contextWindow: 23000, maxOutputTokens: 200 }, [])

    assert.ok(context.length > 0)
    assert.ok(context.includes('CRITICAL-CHECKPOINT'))
    assert.ok(context.includes('PROJECT-MEMORY'))
    assert.ok(context.length < 23000 * 4)
  })
})
