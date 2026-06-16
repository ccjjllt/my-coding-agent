// ============================================================
// keyboard.ts — TUI 键盘事件优先级派发（纯函数）
//
// 把 useInput 回调内堆积的优先级链抽离成一个无副作用的函数：
//   dispatchKeyboardEvent(snapshot, event) -> KeyboardAction[]
//
// 调用方（useTUIKeyboard hook）只需要把动作翻译成 setState/engine 调用。
// 这样就可以在不依赖 Ink/React 的情况下，端到端覆盖键盘优先级链。
//
// 优先级（与 cc-haha 对齐）：
//   1) Help picker — 上下/PgUp/PgDn/Home/End/q/Esc
//   2) Picker (model/theme/session) — type-ahead + 上下 + Enter + Esc
//   3) pendingDialog — 由 createDialogNavigator 内部消化
//   4) suggestion — 上下/Tab/Enter（command 时）/Esc
//   5) 历史 recall（在文本起/止时）
//   6) PgUp/PgDn 滚动消息流
//   7) Ctrl+C / Ctrl+D 退出
//   8) Ctrl+L 清屏
//   9) Enter 提交
//   10) 普通字符输入
// ============================================================

export interface KeyboardKey {
  return?: boolean
  escape?: boolean
  backspace?: boolean
  delete?: boolean
  tab?: boolean
  upArrow?: boolean
  downArrow?: boolean
  leftArrow?: boolean
  rightArrow?: boolean
  pageUp?: boolean
  pageDown?: boolean
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
  meta?: boolean
}

export interface KeyboardEvent {
  input: string
  key: KeyboardKey
  /** Pre-resolved key name (return/escape/up/down/...). Optional. */
  name?: string
}

export interface KeyboardSnapshot {
  /** Active picker (model/theme/session/help) or null. */
  picker: { kind: 'help' | 'model' | 'theme' | 'session' } | null
  pickerQuery: string
  /** True when a modal dialog is on screen. */
  pendingDialog: boolean
  suggestion: { visible: boolean; type: 'file' | 'command' | null }
  isAtStart: boolean
  isAtEnd: boolean
  text: string
}

export type KeyboardAction =
  | { type: 'help.scroll'; delta: number }
  | { type: 'help.home' }
  | { type: 'help.end' }
  | { type: 'help.close' }
  | { type: 'picker.up' }
  | { type: 'picker.down' }
  | { type: 'picker.confirm' }
  | { type: 'picker.cancel' }
  | { type: 'picker.queryAppend'; ch: string }
  | { type: 'picker.queryBackspace' }
  | { type: 'picker.queryClear' }
  | { type: 'dialog.key'; name: string; char: string }
  | { type: 'suggestion.up' }
  | { type: 'suggestion.down' }
  | { type: 'suggestion.accept' }
  | { type: 'suggestion.dismiss' }
  | { type: 'history.previous' }
  | { type: 'history.next' }
  | { type: 'editor.up' }
  | { type: 'editor.down' }
  | { type: 'scroll.pageUp' }
  | { type: 'scroll.pageDown' }
  | { type: 'app.exit' }
  | { type: 'screen.clear' }
  | { type: 'submit' }
  | { type: 'input.handle' }

function keyName(event: KeyboardEvent): string {
  if (event.name) return event.name
  const k = event.key
  if (k.return) return 'return'
  if (k.escape) return 'escape'
  if (k.backspace) return 'backspace'
  if (k.delete) return 'delete'
  if (k.tab) return 'tab'
  if (k.upArrow) return 'up'
  if (k.downArrow) return 'down'
  if (k.leftArrow) return 'left'
  if (k.rightArrow) return 'right'
  if (k.pageUp) return 'pageup'
  if (k.pageDown) return 'pagedown'
  return String(event.input || '').toLowerCase()
}

function isPrintable(input: string, key: KeyboardKey): boolean {
  if (!input || input.length !== 1) return false
  if (key.ctrl || key.meta) return false
  return input >= ' '
}

/**
 * 把单个键盘事件翻译成动作列表。返回一个数组以便后续支持组合动作；
 * 当前每次只发一个动作。空数组表示"该事件未消费"。
 */
export function dispatchKeyboardEvent(snapshot: KeyboardSnapshot, event: KeyboardEvent): KeyboardAction[] {
  const name = keyName(event)
  const { input, key } = event

  // 1) help picker
  if (snapshot.picker?.kind === 'help') {
    if (key.return || name === 'escape' || input === 'q') return [{ type: 'help.close' }]
    if (name === 'up') return [{ type: 'help.scroll', delta: -1 }]
    if (name === 'down') return [{ type: 'help.scroll', delta: 1 }]
    if (name === 'pageup') return [{ type: 'help.scroll', delta: -10 }]
    if (name === 'pagedown' || input === ' ') return [{ type: 'help.scroll', delta: 10 }]
    if (name === 'home') return [{ type: 'help.home' }]
    if (name === 'end') return [{ type: 'help.end' }]
    return []
  }

  // 2) picker (model/theme/session)
  if (snapshot.picker) {
    if (name === 'escape') {
      return snapshot.pickerQuery ? [{ type: 'picker.queryClear' }] : [{ type: 'picker.cancel' }]
    }
    if (name === 'up') return [{ type: 'picker.up' }]
    if (name === 'down') return [{ type: 'picker.down' }]
    if (key.return) return [{ type: 'picker.confirm' }]
    if (key.backspace || key.delete) return [{ type: 'picker.queryBackspace' }]
    if (key.tab || key.ctrl || key.meta) return []
    if (isPrintable(input, key)) return [{ type: 'picker.queryAppend', ch: input }]
    return []
  }

  // 3) pendingDialog → 直接交给 dialog navigator
  if (snapshot.pendingDialog) {
    return [{ type: 'dialog.key', name: key.return ? 'return' : name, char: input }]
  }

  // 4) suggestions (slash / @file)
  if (snapshot.suggestion.visible) {
    if (name === 'escape') return [{ type: 'suggestion.dismiss' }]
    if (name === 'up') return [{ type: 'suggestion.up' }]
    if (name === 'down') return [{ type: 'suggestion.down' }]
    if (key.tab || (key.return && snapshot.suggestion.type === 'command')) return [{ type: 'suggestion.accept' }]
  }

  // 5) history recall when at boundary
  if (name === 'up') {
    if (snapshot.isAtStart) return [{ type: 'history.previous' }]
    return [{ type: 'editor.up' }]
  }
  if (name === 'down') {
    if (snapshot.isAtEnd) return [{ type: 'history.next' }]
    return [{ type: 'editor.down' }]
  }

  // 6) page scroll
  if (name === 'pageup') return [{ type: 'scroll.pageUp' }]
  if (name === 'pagedown') return [{ type: 'scroll.pageDown' }]

  // 7) Ctrl+C / Ctrl+D exit
  if (key.ctrl && (input === 'c' || input === 'd')) return [{ type: 'app.exit' }]

  // 8) Ctrl+L clear screen
  if (key.ctrl && input === 'l') return [{ type: 'screen.clear' }]

  // 9) Enter submits unless shift held (newline)
  if (key.return && !key.shift) {
    if (snapshot.text.trim()) return [{ type: 'submit' }]
    return []
  }

  // 10) fall through to input editor
  return [{ type: 'input.handle' }]
}
