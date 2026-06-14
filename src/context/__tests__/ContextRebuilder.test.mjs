import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { ContextRebuilder } from '../ContextRebuilder.mjs'
import { projectHash } from '../../memory/projectHash.mjs'

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function makeTempRoot(prefix = 'rebuilder-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

async function removeTempRoot(root) {
  let lastError
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      return
    } catch (err) {
      lastError = err
      if (err?.code !== 'EPERM' && err?.code !== 'EBUSY') throw err
      await wait(50)
    }
  }
  throw lastError
}

describe('ContextRebuilder', () => {
  let rebuilder
  let tempDir

  before(async () => {
    tempDir = makeTempRoot()

    const memoryDir = join(tempDir, '.chovy', 'memory', 'sessions', 'ses_1')
    await mkdir(memoryDir, { recursive: true })
    await writeFile(join(memoryDir, 'checkpoint.md'), '# Checkpoint\nActive: Test', 'utf-8')
    await writeFile(join(memoryDir, 'notes.md'), 'Note 1\nNote 2', 'utf-8')

    rebuilder = new ContextRebuilder(join(tempDir, '.chovy', 'memory'))
  })

  after(async () => {
    await removeTempRoot(tempDir)
  })

  it('rebuilds context from available sources', async () => {
    const context = await rebuilder.rebuild('ses_1', { contextWindow: 120000, maxOutputTokens: 8192 }, [])

    assert.ok(context.includes('Session checkpoint') || context.includes('Checkpoint'))
  })

  it('handles missing checkpoint gracefully', async () => {
    const context = await rebuilder.rebuild('ses_nonexistent', { contextWindow: 120000, maxOutputTokens: 8192 }, [])

    assert.equal(typeof context, 'string')
  })

  it('loads hash-scoped project memory for the current project', async () => {
    const hash = projectHash(tempDir)
    const projectDir = join(tempDir, '.chovy', 'memory', 'projects', hash)
    await mkdir(projectDir, { recursive: true })
    await writeFile(join(projectDir, 'MEMORY.md'), 'Project uses hash-scoped durable memory.', 'utf-8')

    const scoped = new ContextRebuilder(join(tempDir, '.chovy', 'memory'), { cwd: tempDir })
    const context = await scoped.rebuild('ses_nonexistent', { contextWindow: 120000, maxOutputTokens: 8192 }, [])

    assert.ok(context.includes('Project memory'))
    assert.ok(context.includes('hash-scoped durable memory'))
  })

  it('keeps high-priority context under a tight large-memory budget', async () => {
    const sessionDir = join(tempDir, '.chovy', 'memory', 'sessions', 'ses_pressure')
    const projectDir = join(tempDir, '.chovy', 'memory', 'projects', projectHash(tempDir))
    const globalDir = join(tempDir, '.chovy', 'memory', 'global')
    await mkdir(sessionDir, { recursive: true })
    await mkdir(projectDir, { recursive: true })
    await mkdir(globalDir, { recursive: true })

    await writeFile(join(sessionDir, 'checkpoint.md'), `CRITICAL-CHECKPOINT\n${'checkpoint '.repeat(2000)}`, 'utf-8')
    await writeFile(join(projectDir, 'MEMORY.md'), `PROJECT-MEMORY\n${'project '.repeat(2000)}`, 'utf-8')
    await writeFile(join(sessionDir, 'notes.md'), `LOWER-PRIORITY-NOTES\n${'notes '.repeat(2000)}`, 'utf-8')
    await writeFile(join(globalDir, 'MEMORY.md'), `GLOBAL-MEMORY\n${'global '.repeat(2000)}`, 'utf-8')

    const scoped = new ContextRebuilder(join(tempDir, '.chovy', 'memory'), { cwd: tempDir })
    const context = await scoped.rebuild('ses_pressure', { contextWindow: 23000, maxOutputTokens: 200 }, [])

    assert.ok(context.length > 0)
    assert.ok(context.includes('CRITICAL-CHECKPOINT'))
    assert.ok(context.includes('PROJECT-MEMORY'))
    assert.ok(context.length < 23000 * 4)
  })

  it('fails explicitly when an existing checkpoint path cannot be read as a file', async () => {
    const memoryRoot = join(tempDir, '.chovy', 'memory')
    const sessionDir = join(memoryRoot, 'sessions', 'ses_bad_checkpoint')
    mkdirSync(sessionDir, { recursive: true })
    mkdirSync(join(sessionDir, 'checkpoint.md'))

    const scoped = new ContextRebuilder(memoryRoot, { cwd: tempDir })
    await assert.rejects(
      () => scoped.rebuild('ses_bad_checkpoint', { contextWindow: 120000, maxOutputTokens: 8192 }, []),
      /Failed to read context file/
    )
  })

  it('fails explicitly when persisted task progress cannot be read', async () => {
    const memoryRoot = join(tempDir, '.chovy', 'memory')
    const taskDir = join(memoryRoot, 'sessions', 'ses_bad_task_progress', 'tasks', 'task_1')
    mkdirSync(taskDir, { recursive: true })
    mkdirSync(join(taskDir, 'progress.md'))

    const scoped = new ContextRebuilder(memoryRoot, { cwd: tempDir })
    await assert.rejects(
      () => scoped.rebuild('ses_bad_task_progress', { contextWindow: 120000, maxOutputTokens: 8192 }, []),
      /Failed to read context file/
    )
  })

  it('rejects unsafe session ids before reading context files', async () => {
    const memoryRoot = join(tempDir, '.chovy', 'memory')
    const scoped = new ContextRebuilder(memoryRoot, { cwd: tempDir })

    await assert.rejects(
      () => scoped.rebuild('../outside', { contextWindow: 120000, maxOutputTokens: 8192 }, []),
      /Session id contains unsafe characters/
    )
    await assert.rejects(
      () => scoped.loadTaskProgress('bad/session', 1000),
      /Failed to load task progress.*Session id contains unsafe characters/
    )
  })

  it('fails explicitly on unsafe persisted task progress directory names', async () => {
    const root = makeTempRoot('rebuilder-task-dir-safety-')
    try {
      const memoryRoot = join(root, '.chovy', 'memory')
      const taskDir = join(memoryRoot, 'sessions', 'ses_bad_task_name', 'tasks', 'bad task')
      mkdirSync(taskDir, { recursive: true })
      writeFileSync(join(taskDir, 'progress.md'), 'should not be consumed')

      const scoped = new ContextRebuilder(memoryRoot, { cwd: root })
      await assert.rejects(
        () => scoped.rebuild('ses_bad_task_name', { contextWindow: 120000, maxOutputTokens: 8192 }, []),
        /Task id contains unsafe characters/
      )
    } finally {
      await removeTempRoot(root)
    }
  })

  it('fails explicitly when the task registry storage path cannot be opened', async () => {
    // A9 修复后 loadTaskProgress 用 tasksDir(memoryRoot, sessionId) = sessions/<id>/tasks。
    // 测试需在新的会话作用域路径下放置损坏的 tasks.db。
    const root = makeTempRoot('rebuilder-bad-task-store-')
    try {
      const memoryRoot = join(root, '.chovy', 'memory')
      const sessionTasksDir = join(memoryRoot, 'sessions', 'ses_bad_registry', 'tasks')
      mkdirSync(sessionTasksDir, { recursive: true })
      mkdirSync(join(sessionTasksDir, 'tasks.db'))

      const scoped = new ContextRebuilder(memoryRoot, { cwd: root })
      await assert.rejects(
        () => scoped.loadTaskProgress('ses_bad_registry', 1000),
        /Failed to load task progress/
      )
    } finally {
      await removeTempRoot(root)
    }
  })

  it('renders task progress with stable ASCII status labels', async () => {
    // A9：TaskRegistry 路径改为 sessions/<sessionId>/tasks（与 loadTaskProgress 一致）。
    const root = makeTempRoot('rebuilder-ascii-tasks-')
    let registry
    try {
      const memoryRoot = join(root, '.chovy', 'memory')
      const scoped = new ContextRebuilder(memoryRoot, { cwd: root })
      const { TaskRegistry } = await import('../../task/TaskRegistry.mjs')
      const sessionTasksDir = join(memoryRoot, 'sessions', 'ses_ascii_tasks', 'tasks')
      registry = new TaskRegistry(sessionTasksDir)

      const task = await registry.create({ sessionId: 'ses_ascii_tasks', summary: 'ship context recovery' })
      await registry.start({ sessionId: 'ses_ascii_tasks', id: task.id })

      const text = await scoped.loadTaskProgress('ses_ascii_tasks', 1000)
      assert.match(text, /\[in_progress\] - ship context recovery/)
      assert.match(text, /^[\x00-\x7F\n\r\t -~]+$/)
    } finally {
      registry?.close()
      await removeTempRoot(root)
    }
  })
})
