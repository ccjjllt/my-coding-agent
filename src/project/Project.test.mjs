import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ProjectManager } from './Project.mjs'

async function withTempProject(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'chovy-project-'))
  try {
    return await fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('ProjectManager', () => {
  it('detects node project metadata from package.json', async () => withTempProject(async (dir) => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'demo-project',
      dependencies: { react: '^18.0.0' },
      scripts: { test: 'node --test', lint: 'eslint .' },
    }))

    const manager = new ProjectManager(dir)
    const info = await manager.detect()

    assert.equal(info.name, 'demo-project')
    assert.equal(info.type, 'node')
    assert.equal(info.framework, 'react')
    assert.equal(info.hasTests, true)
    assert.equal(info.hasLint, true)
  }))

  it('reports malformed package.json during project detection', async () => withTempProject(async (dir) => {
    writeFileSync(join(dir, 'package.json'), '{ bad json')

    const manager = new ProjectManager(dir)

    await assert.rejects(
      () => manager.detect(),
      /Failed to parse package\.json/
    )
  }))

  it('rejects invalid package.json shapes during project detection', async () => withTempProject(async (dir) => {
    writeFileSync(join(dir, 'package.json'), '[]')

    const manager = new ProjectManager(dir)

    await assert.rejects(
      () => manager.detect(),
      /Invalid package\.json.*expected an object/
    )
  }))

  it('reports project directory traversal failures', async () => withTempProject(async (dir) => {
    const badCwd = join(dir, 'not-a-directory')
    writeFileSync(badCwd, 'not a directory')

    const manager = new ProjectManager(badCwd)

    await assert.rejects(
      () => manager.listFiles(),
      /Failed to list project directory/
    )
  }))

  it('returns an empty config when legacy project config is absent', async () => withTempProject(async (dir) => {
    const manager = new ProjectManager(dir)

    assert.deepEqual(await manager.getConfig(), {})
  }))

  it('loads legacy project config objects', async () => withTempProject(async (dir) => {
    mkdirSync(join(dir, '.cc'), { recursive: true })
    writeFileSync(join(dir, '.cc', 'config.json'), JSON.stringify({ model: 'test/model' }))

    const manager = new ProjectManager(dir)

    assert.deepEqual(await manager.getConfig(), { model: 'test/model' })
  }))

  it('reports malformed legacy project config instead of silently ignoring it', async () => withTempProject(async (dir) => {
    mkdirSync(join(dir, '.cc'), { recursive: true })
    writeFileSync(join(dir, '.cc', 'config.json'), '{ bad json')

    const manager = new ProjectManager(dir)

    await assert.rejects(
      () => manager.getConfig(),
      /Invalid project config JSON/
    )
  }))

  it('rejects non-object legacy project config shapes', async () => withTempProject(async (dir) => {
    mkdirSync(join(dir, '.cc'), { recursive: true })
    writeFileSync(join(dir, '.cc', 'config.json'), '[]')

    const manager = new ProjectManager(dir)

    await assert.rejects(
      () => manager.getConfig(),
      /expected an object/
    )
  }))
})
