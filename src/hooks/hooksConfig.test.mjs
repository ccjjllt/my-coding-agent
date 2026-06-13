import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  loadHooksConfig,
  loadHooksFromSource,
  saveHooksConfig,
} from './hooksConfig.mjs'

const tempDirs = []

async function tempProject() {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-hooks-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('hooks config diagnostics', () => {
  it('keeps missing hook config sources compatible with empty hooks', async () => {
    const cwd = await tempProject()

    assert.deepEqual(loadHooksFromSource('projectSettings', cwd), {})
  })

  it('fails loudly when an existing hook config file has malformed JSON', async () => {
    const cwd = await tempProject()
    await mkdir(join(cwd, '.chovy-code'), { recursive: true })
    const settingsPath = join(cwd, '.chovy-code', 'settings.json')
    await writeFile(settingsPath, '{ broken json', 'utf-8')

    assert.throws(
      () => loadHooksConfig(cwd),
      (err) => err.message.includes('Malformed hooks config') && err.message.includes(settingsPath)
    )
  })

  it('fails loudly when hooks is not an object', async () => {
    const cwd = await tempProject()
    await mkdir(join(cwd, '.chovy-code'), { recursive: true })
    const settingsPath = join(cwd, '.chovy-code', 'settings.json')
    await writeFile(settingsPath, JSON.stringify({ hooks: [] }), 'utf-8')

    assert.throws(
      () => loadHooksConfig(cwd),
      (err) => err.message.includes('hooks must be an object') && err.message.includes(settingsPath)
    )
  })

  it('preserves existing settings while saving hooks', async () => {
    const cwd = await tempProject()
    await mkdir(join(cwd, '.chovy-code'), { recursive: true })
    const settingsPath = join(cwd, '.chovy-code', 'settings.json')
    await writeFile(settingsPath, JSON.stringify({ theme: 'dark' }), 'utf-8')

    saveHooksConfig('projectSettings', { SessionStart: [] }, cwd)

    const saved = JSON.parse(await readFile(settingsPath, 'utf-8'))
    assert.equal(saved.theme, 'dark')
    assert.deepEqual(saved.hooks, { SessionStart: [] })
  })

  it('does not overwrite malformed existing settings when saving hooks', async () => {
    const cwd = await tempProject()
    await mkdir(join(cwd, '.chovy-code'), { recursive: true })
    const settingsPath = join(cwd, '.chovy-code', 'settings.json')
    await writeFile(settingsPath, '{ broken json', 'utf-8')

    assert.throws(
      () => saveHooksConfig('projectSettings', { SessionStart: [] }, cwd),
      (err) => err.message.includes('Malformed hooks config') && err.message.includes(settingsPath)
    )
    assert.equal(await readFile(settingsPath, 'utf-8'), '{ broken json')
  })
})
