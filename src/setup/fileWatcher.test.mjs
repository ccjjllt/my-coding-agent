import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  startFileWatcher,
  onFileChange,
  stopAllWatchers,
  getWatcherStatus,
  resetWatcherDiagnostics,
} from './fileWatcher.mjs'
import { setup } from './setup.mjs'

const tempDirs = []

async function tempProject() {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-file-watcher-'))
  tempDirs.push(dir)
  return dir
}

async function writeProjectSettings(cwd, content = JSON.stringify({ hooks: {} })) {
  await mkdir(join(cwd, '.chovy-code'), { recursive: true })
  await writeFile(join(cwd, '.chovy-code', 'settings.json'), content, 'utf-8')
}

afterEach(async () => {
  stopAllWatchers()
  resetWatcherDiagnostics()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('setup file watcher diagnostics', () => {
  it('keeps missing optional watch targets compatible', async () => {
    const cwd = await tempProject()
    let watchCalls = 0

    const watcher = startFileWatcher(cwd, {
      watchImpl: () => {
        watchCalls += 1
        return { close() {} }
      },
    })

    assert.equal(watchCalls, 0)
    assert.equal(watcher.watchers.size, 0)
    assert.deepEqual(getWatcherStatus().errors, [])
  })

  it('records path-specific diagnostics when an existing watch target cannot start', async () => {
    const cwd = await tempProject()
    await writeProjectSettings(cwd)
    const reported = []

    const watcher = startFileWatcher(cwd, {
      onError: event => reported.push(event),
      watchImpl: () => {
        throw new Error('watch unavailable')
      },
    })

    assert.equal(watcher.watchers.size, 0)
    assert.equal(reported.length, 1)
    assert.equal(reported[0].kind, 'watch-start')
    assert.match(reported[0].file, /settings\.json$/)
    assert.match(reported[0].message, /watch unavailable/)
    assert.equal(getWatcherStatus().errors[0].kind, 'watch-start')
  })

  it('isolates callback failures and keeps notifying registered listeners', async () => {
    const cwd = await tempProject()
    await writeProjectSettings(cwd)
    const reported = []
    let listenerCalled = false
    let capturedHandler = null

    onFileChange('.chovy-code/settings.json', () => {
      listenerCalled = true
    })

    startFileWatcher(cwd, {
      onError: event => reported.push(event),
      onChange: () => {
        throw new Error('refresh failed')
      },
      watchImpl: (_file, _options, handler) => {
        capturedHandler = handler
        return new EventEmitter()
      },
    })

    capturedHandler('change', 'settings.json')

    assert.equal(listenerCalled, true)
    assert.equal(reported.length, 1)
    assert.equal(reported[0].kind, 'change-callback')
    assert.match(reported[0].message, /refresh failed/)
  })

  it('surfaces watcher startup diagnostics through setup warnings', async () => {
    const cwd = await tempProject()
    await writeProjectSettings(cwd)

    const result = await setup({
      cwd,
      enableWatcher: true,
      watcherOptions: {
        watchImpl: () => {
          throw new Error('watch unavailable')
        },
      },
    })

    assert.equal(result.ok, true)
    assert.ok(result.warnings.some(w => w.includes('File watcher watch-start failed') && w.includes('watch unavailable')))
  })
})
