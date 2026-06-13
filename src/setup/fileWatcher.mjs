import { watch as fsWatch } from 'fs'
import { join } from 'path'
import { existsSync as fsExistsSync } from 'fs'

const watchers = new Map()
const listeners = new Map()
const errors = []

const WATCH_PATTERNS = [
  '.chovy-code/settings.json',
  '.chovy-code/settings.local.json',
  '.chovy-code/agents/',
  'CLAUDE.md',
  '.claude.md',
]

function errorRecord(kind, pattern, filePath, err) {
  return {
    kind,
    pattern,
    file: filePath,
    message: err?.message || String(err),
    error: err,
    timestamp: Date.now(),
  }
}

function recordError(record, onError) {
  errors.push(record)
  if (typeof onError === 'function') {
    try {
      onError(record)
    } catch (err) {
      errors.push(errorRecord('error-callback', record.pattern, record.file, err))
    }
  }
}

export function startFileWatcher(cwd, options = {}) {
  const {
    onChange,
    onError,
    watchImpl = fsWatch,
    existsImpl = fsExistsSync,
  } = options

  for (const pattern of WATCH_PATTERNS) {
    const filePath = join(cwd, pattern)

    if (!existsImpl(filePath)) continue

    try {
      const watcher = watchImpl(filePath, { persistent: false }, (eventType, filename) => {
        const event = {
          type: eventType,
          file: filePath,
          filename,
          timestamp: Date.now(),
        }

        if (typeof onChange === 'function') {
          try {
            onChange(event)
          } catch (err) {
            recordError(errorRecord('change-callback', pattern, filePath, err), onError)
          }
        }

        const callbacks = listeners.get(pattern) || []
        for (const cb of callbacks) {
          try {
            cb(event)
          } catch (err) {
            recordError(errorRecord('listener-callback', pattern, filePath, err), onError)
          }
        }
      })

      if (watcher && typeof watcher.on === 'function') {
        watcher.on('error', (err) => {
          recordError(errorRecord('watcher-runtime', pattern, filePath, err), onError)
        })
      }

      watchers.set(pattern, watcher)
    } catch (err) {
      recordError(errorRecord('watch-start', pattern, filePath, err), onError)
    }
  }

  return {
    stop: () => stopAllWatchers({ onError }),
    watchers,
    errors,
  }
}

export function onFileChange(pattern, callback) {
  if (typeof callback !== 'function') {
    throw new TypeError('file watcher callback must be a function')
  }
  if (!listeners.has(pattern)) listeners.set(pattern, [])
  listeners.get(pattern).push(callback)
}

export function stopAllWatchers(options = {}) {
  const { onError } = options
  for (const [pattern, watcher] of watchers) {
    try {
      watcher?.close?.()
    } catch (err) {
      recordError(errorRecord('watch-stop', pattern, null, err), onError)
    }
  }
  watchers.clear()
  listeners.clear()
}

export function getWatcherStatus() {
  return {
    active: watchers.size,
    patterns: Array.from(watchers.keys()),
    errors: errors.map(({ error, ...record }) => record),
  }
}

export function resetWatcherDiagnostics() {
  errors.length = 0
}
