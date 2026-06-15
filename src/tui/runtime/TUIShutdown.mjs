// ============================================================
// TUI shutdown helpers
// Keep process-level exit cleanup small, synchronous, and testable.
// ============================================================

import { writeSync as fsWriteSync } from 'fs'

export const TERMINAL_RESET = [
  '\x1b[0m', // reset style
  '\x1b[?25h', // show cursor
  '\x1b[?1000l',
  '\x1b[?1002l',
  '\x1b[?1003l',
  '\x1b[?1006l', // disable common mouse tracking modes
  '\x1b[?1004l', // disable focus reporting
  '\x1b[?2004l', // disable bracketed paste
].join('')

function writeStream(stream, text) {
  if (!text) return
  try {
    if (typeof stream?.write === 'function') {
      stream.write(text)
      return
    }
    fsWriteSync(typeof stream?.fd === 'number' ? stream.fd : 2, text)
  } catch {}
}

export function resetTerminal({ stream = process.stdout, writeSync = fsWriteSync } = {}) {
  if (!stream?.isTTY) return false
  try {
    writeSync(typeof stream.fd === 'number' ? stream.fd : 1, TERMINAL_RESET)
    return true
  } catch {
    return false
  }
}

async function settleWithin(task, timeoutMs) {
  let timer = null
  try {
    await Promise.race([
      Promise.resolve(task),
      new Promise(resolve => {
        timer = setTimeout(resolve, Math.max(0, timeoutMs))
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function createTUIShutdown({
  instance = null,
  stdout = process.stdout,
  stderr = process.stderr,
  exit = process.exit,
  setExitCode = code => { process.exitCode = code },
  timeoutMs = 1500,
  writeSync = fsWriteSync,
} = {}) {
  let shuttingDown = false

  async function shutdown(exitCode = 0, options = {}) {
    if (shuttingDown) return false
    shuttingDown = true
    setExitCode(exitCode)

    resetTerminal({ stream: stdout, writeSync })
    if (options.finalMessage) writeStream(stderr, `${options.finalMessage}\n`)

    await settleWithin(Promise.resolve().then(() => instance?.unmount?.()), timeoutMs)
    exit(exitCode)
    return true
  }

  return {
    shutdown,
    isShuttingDown: () => shuttingDown,
  }
}
