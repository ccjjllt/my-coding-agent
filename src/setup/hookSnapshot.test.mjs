import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { captureHooksConfigSnapshot, resetSnapshot } from './hookSnapshot.mjs'
import { setup } from './setup.mjs'

const tempDirs = []

async function tempProject() {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-hook-snapshot-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  resetSnapshot()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('hook snapshot diagnostics', () => {
  it('keeps missing hook settings compatible with an empty snapshot', async () => {
    const cwd = await tempProject()

    const snapshot = captureHooksConfigSnapshot(cwd)

    assert.deepEqual(snapshot.config, {})
    assert.equal(snapshot.cwd, cwd)
  })

  it('fails loudly when snapshot source JSON is malformed', async () => {
    const cwd = await tempProject()
    await mkdir(join(cwd, '.chovy-code'), { recursive: true })
    const settingsPath = join(cwd, '.chovy-code', 'settings.json')
    await writeFile(settingsPath, '{ broken json', 'utf-8')

    assert.throws(
      () => captureHooksConfigSnapshot(cwd),
      (err) => err.message.includes('Malformed hook snapshot source') && err.message.includes(settingsPath)
    )
  })

  it('surfaces malformed hook snapshots through setup warnings', async () => {
    const cwd = await tempProject()
    await mkdir(join(cwd, '.chovy-code'), { recursive: true })
    const settingsPath = join(cwd, '.chovy-code', 'settings.json')
    await writeFile(settingsPath, '{ broken json', 'utf-8')

    const result = await setup({ cwd, enableWatcher: false })

    assert.equal(result.ok, true)
    assert.equal(result.hookSnapshot, null)
    assert.ok(result.warnings.some(w => w.includes('Hook snapshot failed') && w.includes(settingsPath)))
  })
})
