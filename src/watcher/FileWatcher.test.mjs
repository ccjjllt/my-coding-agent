import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { FileWatcher, getFileWatcher, resetFileWatcher } from './FileWatcher.mjs'

const tempDirs = []

async function tempProject() {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-general-watcher-'))
  tempDirs.push(dir)
  return dir
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitFor(predicate, { timeout = 500, interval = 10 } = {}) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (predicate()) return true
    await wait(interval)
  }
  return false
}

afterEach(async () => {
  resetFileWatcher()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('FileWatcher', () => {
  it('scans initial files and starts a callback-style fs watcher', async () => {
    const cwd = await tempProject()
    const filePath = join(cwd, 'hello.txt')
    await writeFile(filePath, 'hello', 'utf-8')
    let watchedPath = ''
    let handler = null

    const watcher = new FileWatcher({
      cwd,
      debounce: 5,
      watchImpl: (path, _options, callback) => {
        watchedPath = path
        handler = callback
        return new EventEmitter()
      },
    })

    await watcher.start([cwd])

    assert.equal(watchedPath, cwd)
    assert.equal(typeof handler, 'function')
    assert.equal(watcher.watchers.size, 1)
    assert.equal(watcher.isWatching(filePath), true)
    assert.equal(watcher.getFiles().includes(filePath), true)
  })

  it('emits add and change events from watcher callbacks', async () => {
    const cwd = await tempProject()
    const existingPath = join(cwd, 'existing.txt')
    await writeFile(existingPath, 'one', 'utf-8')
    let handler = null
    const changes = []

    const watcher = new FileWatcher({
      cwd,
      debounce: 5,
      watchImpl: (_path, _options, callback) => {
        handler = callback
        return new EventEmitter()
      },
    })
    watcher.on('change', event => changes.push(event))

    await watcher.start([cwd])

    const newPath = join(cwd, 'new.txt')
    await writeFile(newPath, 'new', 'utf-8')
    handler('change', 'new.txt')
    assert.equal(await waitFor(() => changes.length >= 1), true)

    await writeFile(existingPath, 'two', 'utf-8')
    handler('change', 'existing.txt')
    assert.equal(await waitFor(() => changes.length >= 2), true)

    assert.equal(changes[0].type, 'add')
    assert.equal(changes[0].path, newPath)
    assert.equal(changes[1].type, 'change')
    assert.equal(changes[1].path, existingPath)
  })

  it('treats rename events for newly-created files as add events', async () => {
    const cwd = await tempProject()
    let handler = null
    const changes = []

    const watcher = new FileWatcher({
      cwd,
      debounce: 5,
      watchImpl: (_path, _options, callback) => {
        handler = callback
        return new EventEmitter()
      },
    })
    watcher.on('change', event => changes.push(event))

    await watcher.start([cwd])

    const newPath = join(cwd, 'created-by-rename.txt')
    await writeFile(newPath, 'new', 'utf-8')
    handler('rename', 'created-by-rename.txt')
    assert.equal(await waitFor(() => changes.length >= 1), true)

    assert.equal(changes.length, 1)
    assert.equal(changes[0].type, 'add')
    assert.equal(changes[0].path, newPath)
    assert.equal(watcher.isWatching(newPath), true)
  })

  it('emits unlink when a watched file disappears', async () => {
    const cwd = await tempProject()
    const filePath = join(cwd, 'gone.txt')
    await writeFile(filePath, 'present', 'utf-8')
    let handler = null
    const changes = []

    const watcher = new FileWatcher({
      cwd,
      debounce: 5,
      watchImpl: (_path, _options, callback) => {
        handler = callback
        return new EventEmitter()
      },
    })
    watcher.on('change', event => changes.push(event))

    await watcher.start([cwd])
    await unlink(filePath)
    handler('rename', 'gone.txt')
    assert.equal(await waitFor(() => changes.length >= 1), true)

    assert.equal(changes.length, 1)
    assert.equal(changes[0].type, 'unlink')
    assert.equal(changes[0].path, filePath)
    assert.equal(watcher.isWatching(filePath), false)
  })

  it('reports watch start failures without crashing when no error listener is registered', async () => {
    const cwd = await tempProject()
    const diagnostics = []

    const watcher = new FileWatcher({
      cwd,
      watchImpl: () => {
        throw new Error('watch unavailable')
      },
    })
    watcher.on('watcherError', event => diagnostics.push(event))

    await watcher.start([cwd])

    assert.equal(diagnostics.length, 1)
    assert.equal(diagnostics[0].kind, 'watch-start')
    assert.equal(diagnostics[0].path, cwd)
    assert.match(diagnostics[0].message, /watch unavailable/)
  })

  it('reports runtime watcher errors through watcherError and optional error listeners', async () => {
    const cwd = await tempProject()
    const nativeWatcher = new EventEmitter()
    nativeWatcher.close = () => {}
    const watcherErrors = []
    const errorEvents = []

    const watcher = new FileWatcher({
      cwd,
      watchImpl: () => nativeWatcher,
    })
    watcher.on('watcherError', event => watcherErrors.push(event))
    watcher.on('error', event => errorEvents.push(event))

    await watcher.start([cwd])
    nativeWatcher.emit('error', new Error('native failure'))

    assert.equal(watcherErrors.length, 1)
    assert.equal(errorEvents.length, 1)
    assert.equal(watcherErrors[0].kind, 'watch-runtime')
    assert.match(watcherErrors[0].message, /native failure/)
  })

  it('resets the singleton watcher instance', async () => {
    const cwd = await tempProject()
    let closed = false
    const first = getFileWatcher({
      cwd,
      watchImpl: () => ({ close: () => { closed = true } }),
    })

    await first.start([cwd])
    resetFileWatcher()
    const second = getFileWatcher({ cwd })

    assert.notEqual(first, second)
    assert.equal(closed, true)
    await second.stop()
  })
})
