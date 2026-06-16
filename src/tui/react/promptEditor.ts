export interface PromptEditorState {
  text: string
  cursor: number
}

export interface PromptInputKey {
  name?: string
  char?: string
  ctrl?: boolean
  shift?: boolean
  meta?: boolean
  alt?: boolean
  paste?: string
}

export interface PromptCursorSegments {
  before: string
  cursor: string
  after: string
  atEnd: boolean
}

function charsOf(text: string): string[] {
  return Array.from(String(text || ''))
}

export function promptTextLength(text: string): number {
  return charsOf(text).length
}

export function clampPromptCursor(text: string, cursor = promptTextLength(text)): number {
  const value = Math.floor(Number(cursor))
  if (!Number.isFinite(value)) return promptTextLength(text)
  return Math.max(0, Math.min(promptTextLength(text), value))
}

export function createPromptEditorState(text = '', cursor = promptTextLength(text)): PromptEditorState {
  const value = String(text || '')
  return { text: value, cursor: clampPromptCursor(value, cursor) }
}

export function codePointOffsetToStringIndex(text: string, offset: number): number {
  return charsOf(text).slice(0, clampPromptCursor(text, offset)).join('').length
}

export function splitPromptAtCursor(state: PromptEditorState): PromptCursorSegments {
  const value = String(state?.text || '')
  const chars = charsOf(value)
  const cursor = clampPromptCursor(value, state?.cursor)
  const atEnd = cursor >= chars.length
  const underCursor = atEnd ? ' ' : chars[cursor]
  return {
    before: chars.slice(0, cursor).join(''),
    cursor: underCursor === '\n' ? ' ' : underCursor,
    after: chars.slice(atEnd ? cursor : cursor + 1).join(''),
    atEnd,
  }
}

export function insertPromptText(state: PromptEditorState, insert: string): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  const incoming = charsOf(insert)
  const text = [...chars.slice(0, cursor), ...incoming, ...chars.slice(cursor)].join('')
  return { text, cursor: cursor + incoming.length }
}

export function deletePromptBackward(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  if (cursor <= 0) return { text: chars.join(''), cursor }
  const text = [...chars.slice(0, cursor - 1), ...chars.slice(cursor)].join('')
  return { text, cursor: cursor - 1 }
}

export function deletePromptForward(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  if (cursor >= chars.length) return { text: chars.join(''), cursor }
  const text = [...chars.slice(0, cursor), ...chars.slice(cursor + 1)].join('')
  return { text, cursor }
}

export function movePromptCursor(state: PromptEditorState, delta: number): PromptEditorState {
  const text = String(state?.text || '')
  return { text, cursor: clampPromptCursor(text, clampPromptCursor(text, state?.cursor) + delta) }
}

function lineStart(chars: string[], cursor: number): number {
  for (let i = Math.max(0, cursor - 1); i >= 0; i--) {
    if (chars[i] === '\n') return i + 1
  }
  return 0
}

function lineEnd(chars: string[], cursor: number): number {
  for (let i = Math.max(0, cursor); i < chars.length; i++) {
    if (chars[i] === '\n') return i
  }
  return chars.length
}

export function movePromptLineStart(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  return { text: chars.join(''), cursor: lineStart(chars, cursor) }
}

export function movePromptLineEnd(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  return { text: chars.join(''), cursor: lineEnd(chars, cursor) }
}

export function movePromptUp(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  const start = lineStart(chars, cursor)
  if (start === 0) return { text: chars.join(''), cursor: 0 }
  const col = cursor - start
  const prevEnd = start - 1
  const prevStart = lineStart(chars, prevEnd)
  return { text: chars.join(''), cursor: Math.min(prevStart + col, prevEnd) }
}

export function movePromptDown(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  const end = lineEnd(chars, cursor)
  if (end >= chars.length) return { text: chars.join(''), cursor: chars.length }
  const col = cursor - lineStart(chars, cursor)
  const nextStart = end + 1
  const nextEnd = lineEnd(chars, nextStart)
  return { text: chars.join(''), cursor: Math.min(nextStart + col, nextEnd) }
}

function isSpace(char: string | undefined): boolean {
  return char == null || /\s/u.test(char)
}

export function movePromptWordBackward(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  let cursor = clampPromptCursor(state?.text || '', state?.cursor)
  while (cursor > 0 && isSpace(chars[cursor - 1])) cursor--
  while (cursor > 0 && !isSpace(chars[cursor - 1])) cursor--
  return { text: chars.join(''), cursor }
}

export function movePromptWordForward(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  let cursor = clampPromptCursor(state?.text || '', state?.cursor)
  while (cursor < chars.length && isSpace(chars[cursor])) cursor++
  while (cursor < chars.length && !isSpace(chars[cursor])) cursor++
  return { text: chars.join(''), cursor }
}

export function deletePromptToLineStart(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  const start = lineStart(chars, cursor)
  const text = [...chars.slice(0, start), ...chars.slice(cursor)].join('')
  return { text, cursor: start }
}

export function deletePromptToLineEnd(state: PromptEditorState): PromptEditorState {
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  const end = lineEnd(chars, cursor)
  const text = [...chars.slice(0, cursor), ...chars.slice(end)].join('')
  return { text, cursor }
}

export function deletePromptWordBackward(state: PromptEditorState): PromptEditorState {
  const before = movePromptWordBackward(state)
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  const text = [...chars.slice(0, before.cursor), ...chars.slice(cursor)].join('')
  return { text, cursor: before.cursor }
}

export function deletePromptWordForward(state: PromptEditorState): PromptEditorState {
  const after = movePromptWordForward(state)
  const chars = charsOf(state?.text || '')
  const cursor = clampPromptCursor(state?.text || '', state?.cursor)
  const text = [...chars.slice(0, cursor), ...chars.slice(after.cursor)].join('')
  return { text, cursor }
}

export function applyPromptKey(
  state: PromptEditorState,
  key: PromptInputKey,
): { state: PromptEditorState; handled: boolean } {
  const name = String(key?.name || '').toLowerCase()
  const current = createPromptEditorState(state?.text || '', state?.cursor)

  if (key.paste) return { state: insertPromptText(current, key.paste), handled: true }
  if ((name === 'return' && (key.shift || key.ctrl || key.alt || key.meta)) || (name === 'j' && key.ctrl)) {
    return { state: insertPromptText(current, '\n'), handled: true }
  }
  if (name === 'up') return { state: movePromptUp(current), handled: true }
  if (name === 'down') return { state: movePromptDown(current), handled: true }
  if (name === 'home' || (name === 'a' && key.ctrl && !key.alt && !key.meta)) {
    return { state: movePromptLineStart(current), handled: true }
  }
  if (name === 'end' || (name === 'e' && key.ctrl && !key.alt && !key.meta)) {
    return { state: movePromptLineEnd(current), handled: true }
  }
  if ((name === 'b' && (key.alt || key.meta)) || (name === 'left' && (key.alt || key.meta || key.ctrl))) {
    return { state: movePromptWordBackward(current), handled: true }
  }
  if ((name === 'f' && (key.alt || key.meta)) || (name === 'right' && (key.alt || key.meta || key.ctrl))) {
    return { state: movePromptWordForward(current), handled: true }
  }
  if (name === 'left' || (name === 'b' && key.ctrl && !key.alt && !key.meta)) {
    return { state: movePromptCursor(current, -1), handled: true }
  }
  if (name === 'right' || (name === 'f' && key.ctrl && !key.alt && !key.meta)) {
    return { state: movePromptCursor(current, 1), handled: true }
  }
  if (name === 'backspace' && (key.ctrl || key.alt || key.meta)) {
    return { state: deletePromptWordBackward(current), handled: true }
  }
  if (name === 'backspace') return { state: deletePromptBackward(current), handled: true }
  if (name === 'delete' && (key.ctrl || key.alt || key.meta)) {
    return { state: deletePromptWordForward(current), handled: true }
  }
  if (name === 'delete') return { state: deletePromptForward(current), handled: true }
  if (name === 'w' && key.ctrl) return { state: deletePromptWordBackward(current), handled: true }
  if (name === 'd' && (key.alt || key.meta)) return { state: deletePromptWordForward(current), handled: true }
  if (name === 'u' && key.ctrl) return { state: deletePromptToLineStart(current), handled: true }
  if (name === 'k' && key.ctrl) return { state: deletePromptToLineEnd(current), handled: true }
  if (key.char && !key.ctrl && !key.alt && !key.meta) {
    return { state: insertPromptText(current, key.char), handled: true }
  }

  return { state: current, handled: false }
}
