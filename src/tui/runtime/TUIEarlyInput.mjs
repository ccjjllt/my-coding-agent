// ============================================================
// Early input capture for the React TUI.
// Captures keystrokes typed during startup and pre-fills the prompt.
// ============================================================

let buffer = ''
let capturing = false
let readableHandler = null
let activeStdin = null
let previousRawMode = false
let exitEarly = code => process.exit(code)

function removeLastCodePoint(text) {
  const chars = Array.from(text)
  chars.pop()
  return chars.join('')
}

function shouldCapture({ stdin = process.stdin, argv = process.argv } = {}) {
  return !!(
    stdin?.isTTY &&
    typeof stdin.setRawMode === 'function' &&
    typeof stdin.on === 'function' &&
    typeof stdin.read === 'function' &&
    !argv.includes('-p') &&
    !argv.includes('--print')
  )
}

function skipEscapeSequence(str, index) {
  let i = index + 1
  if (str[i] === '[') i++
  while (i < str.length) {
    const code = str.charCodeAt(i)
    i++
    if (code >= 64 && code <= 126) break
  }
  return i
}

function processChunk(str) {
  let i = 0
  while (i < str.length) {
    const char = str[i]
    const code = char.charCodeAt(0)

    if (code === 3) {
      stopCapturingEarlyInput({ restoreRawMode: true })
      exitEarly(130)
      return
    }

    if (code === 4) {
      stopCapturingEarlyInput({ restoreRawMode: true })
      return
    }

    if (code === 8 || code === 127) {
      buffer = removeLastCodePoint(buffer)
      i++
      continue
    }

    if (code === 27) {
      i = skipEscapeSequence(str, i)
      continue
    }

    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      i++
      continue
    }

    buffer += code === 13 ? '\n' : char
    i++
  }
}

export function startCapturingEarlyInput(options = {}) {
  if (capturing || !shouldCapture(options)) return false

  const stdin = options.stdin || process.stdin
  activeStdin = stdin
  previousRawMode = !!stdin.isRaw
  exitEarly = typeof options.exit === 'function' ? options.exit : exitEarly
  buffer = ''

  try {
    stdin.setEncoding?.('utf8')
    stdin.setRawMode(true)
    stdin.resume?.()
    stdin.ref?.()

    readableHandler = () => {
      let chunk = stdin.read()
      while (chunk !== null) {
        if (typeof chunk === 'string') processChunk(chunk)
        chunk = stdin.read()
      }
    }
    stdin.on('readable', readableHandler)
    capturing = true
    return true
  } catch {
    capturing = false
    activeStdin = null
    readableHandler = null
    return false
  }
}

export function stopCapturingEarlyInput({ restoreRawMode = false } = {}) {
  if (!capturing && !activeStdin) return

  const stdin = activeStdin
  if (readableHandler) {
    try { stdin?.removeListener?.('readable', readableHandler) } catch {}
  }
  if (restoreRawMode) {
    try { stdin?.setRawMode?.(previousRawMode) } catch {}
  }

  capturing = false
  activeStdin = null
  readableHandler = null
}

export function consumeEarlyInput() {
  stopCapturingEarlyInput()
  const text = buffer.trim()
  buffer = ''
  return text
}

export function hasEarlyInput() {
  return buffer.trim().length > 0
}

export function isCapturingEarlyInput() {
  return capturing
}

export function resetEarlyInputForTesting() {
  stopCapturingEarlyInput({ restoreRawMode: true })
  buffer = ''
  exitEarly = code => process.exit(code)
}
