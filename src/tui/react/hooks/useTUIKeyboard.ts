// ============================================================
// useTUIKeyboard.ts
// 把 dispatchKeyboardEvent 的动作翻译成 React 状态/副作用更新。
// App.tsx 只需挂这一个 hook，不再持有键盘优先级链的细节。
// ============================================================

import { useInput } from 'ink'
import { useCallback } from 'react'
import { dispatchKeyboardEvent, type KeyboardSnapshot, type KeyboardAction } from '../keyboard'
import { acceptSuggestion, emptySuggestion, moveSuggestionSelection } from '../autocomplete'
import { listThemeNames } from '../theme'
import { filterPickerIndices, pickerSelectedOriginalIndex } from '../pickerFilter'
import { clampHelpScroll } from '../components/dialogs/HelpDialog'
import { clampMessageScroll } from '../messageWindow'

export interface KeyboardWiring {
  /** Snapshot factory called on every key event (must be cheap). */
  snapshot: () => KeyboardSnapshot

  /** Help dialog */
  helpRowCount: number
  helpViewportRows: number
  setHelpScroll: (next: (current: number) => number) => void

  /** Picker (model/theme/session) */
  picker: { kind: 'help' | 'model' | 'theme' | 'session'; options?: any[] } | null
  pickerIndex: number
  pickerQuery: string
  setPickerIndex: (next: number | ((current: number) => number)) => void
  setPickerQuery: (next: string | ((current: string) => string)) => void
  resolvePicker: (value: string | null) => void
  pickerOptionValue: (picker: any, index: number) => string | null

  /** Dialog navigator */
  dialogHandleKey: (event: { name: string; char: string }) => void
  resetDialogNavigator: () => void

  /** Suggestions */
  suggestion: { visible: boolean; type: 'file' | 'command' | null; items: any[]; selectedIndex: number; trigger: any }
  setSuggestion: (next: any | ((current: any) => any)) => void

  /** Input editor */
  inputState: {
    text: string
    cursor: number
    setText: (next: string, cursor?: number) => void
    clear: () => void
    handleInput: (key: any) => boolean
    isAtStart: () => boolean
    isAtEnd: () => boolean
    recallPrevious: () => boolean
    recallNext: () => boolean
    commitHistory: (entry?: string) => void
  }
  inputTextRef: { current: string }

  /** Engine actions */
  scrollOffset: number
  setScrollOffset: (next: number) => void
  messageViewportItems: number
  timelineItemCount: number
  submit: (text: string) => void
  command: (payload: { command: string; args: string }) => void
  exit: () => void
  appExit: () => void

  /** Direct stdout for screen clear. */
  clearScreen: () => void
}

function inputKeyName(input: string, key: Record<string, any>): string {
  if (key.return) return 'return'
  if (key.escape) return 'escape'
  if (key.backspace) return 'backspace'
  if (key.delete) return 'delete'
  if (key.tab) return 'tab'
  if (key.leftArrow) return 'left'
  if (key.rightArrow) return 'right'
  if (key.upArrow) return 'up'
  if (key.downArrow) return 'down'
  if (key.pageUp) return 'pageup'
  if (key.pageDown) return 'pagedown'
  return String(key.name || input || '').toLowerCase()
}

export function useTUIKeyboard(wiring: KeyboardWiring) {
  const apply = useCallback((action: KeyboardAction, ctx: { input: string; key: any; name: string }) => {
    switch (action.type) {
      case 'help.close':
        wiring.resolvePicker(null)
        return
      case 'help.scroll':
        wiring.setHelpScroll((current) => clampHelpScroll(current + action.delta, wiring.helpRowCount, wiring.helpViewportRows))
        return
      case 'help.home':
        wiring.setHelpScroll(() => 0)
        return
      case 'help.end':
        wiring.setHelpScroll(() => clampHelpScroll(wiring.helpRowCount, wiring.helpRowCount, wiring.helpViewportRows))
        return
      case 'picker.cancel':
        wiring.setPickerIndex(0)
        wiring.resolvePicker(null)
        return
      case 'picker.queryClear':
        wiring.setPickerQuery('')
        wiring.setPickerIndex(0)
        return
      case 'picker.up': {
        const items = wiring.picker?.kind === 'theme' ? listThemeNames() : (wiring.picker?.options || [])
        const filtered = filterPickerIndices(items as any[], wiring.pickerQuery)
        const max = Math.max(0, filtered.length - 1)
        wiring.setPickerIndex((i) => Math.max(0, Math.min(max, i - 1)))
        return
      }
      case 'picker.down': {
        const items = wiring.picker?.kind === 'theme' ? listThemeNames() : (wiring.picker?.options || [])
        const filtered = filterPickerIndices(items as any[], wiring.pickerQuery)
        const max = Math.max(0, filtered.length - 1)
        wiring.setPickerIndex((i) => Math.max(0, Math.min(max, i + 1)))
        return
      }
      case 'picker.confirm': {
        const items = wiring.picker?.kind === 'theme' ? listThemeNames() : (wiring.picker?.options || [])
        const filtered = filterPickerIndices(items as any[], wiring.pickerQuery)
        const original = pickerSelectedOriginalIndex(filtered, wiring.pickerIndex)
        const value = wiring.pickerOptionValue(wiring.picker, original)
        wiring.setPickerIndex(0)
        wiring.setPickerQuery('')
        wiring.resolvePicker(value)
        return
      }
      case 'picker.queryBackspace':
        wiring.setPickerQuery((q) => q.slice(0, -1))
        wiring.setPickerIndex(0)
        return
      case 'picker.queryAppend':
        wiring.setPickerQuery((q) => q + action.ch)
        wiring.setPickerIndex(0)
        return
      case 'dialog.key':
        wiring.dialogHandleKey({ name: action.name, char: action.char })
        return
      case 'suggestion.dismiss':
        wiring.setSuggestion(emptySuggestion)
        return
      case 'suggestion.up':
        wiring.setSuggestion((current: any) => moveSuggestionSelection(current, -1))
        return
      case 'suggestion.down':
        wiring.setSuggestion((current: any) => moveSuggestionSelection(current, 1))
        return
      case 'suggestion.accept': {
        const next = acceptSuggestion(wiring.inputState.text, wiring.suggestion as any)
        wiring.inputTextRef.current = next
        wiring.inputState.setText(next)
        wiring.setSuggestion(emptySuggestion)
        return
      }
      case 'history.previous':
        if (wiring.inputState.recallPrevious()) wiring.setSuggestion(emptySuggestion)
        return
      case 'history.next':
        if (wiring.inputState.recallNext()) wiring.setSuggestion(emptySuggestion)
        return
      case 'editor.up':
        wiring.inputState.handleInput({ name: 'up' })
        return
      case 'editor.down':
        wiring.inputState.handleInput({ name: 'down' })
        return
      case 'scroll.pageUp':
        wiring.setScrollOffset(clampMessageScroll(wiring.scrollOffset + wiring.messageViewportItems, wiring.timelineItemCount, wiring.messageViewportItems))
        return
      case 'scroll.pageDown':
        wiring.setScrollOffset(clampMessageScroll(wiring.scrollOffset - wiring.messageViewportItems, wiring.timelineItemCount, wiring.messageViewportItems))
        return
      case 'app.exit':
        wiring.exit()
        setTimeout(() => wiring.appExit(), 50)
        return
      case 'screen.clear':
        wiring.clearScreen()
        return
      case 'submit': {
        const text = wiring.inputState.text
        if (text.trim().startsWith('/')) {
          const trimmed = text.trim()
          const space = trimmed.indexOf(' ')
          const command = space > 0 ? trimmed.slice(1, space) : trimmed.slice(1)
          const args = space > 0 ? trimmed.slice(space + 1).trim() : ''
          wiring.command({ command, args })
        } else {
          wiring.submit(text)
        }
        wiring.inputState.commitHistory(text)
        wiring.inputTextRef.current = ''
        wiring.inputState.clear()
        wiring.setSuggestion(emptySuggestion)
        return
      }
      case 'input.handle':
        wiring.inputState.handleInput({
          name: ctx.name,
          char: ctx.input,
          ctrl: ctx.key.ctrl,
          shift: ctx.key.shift,
          alt: ctx.key.alt,
          meta: ctx.key.meta,
        })
        return
      default:
        return
    }
  }, [wiring])

  useInput((input, key) => {
    const name = inputKeyName(input, key as any)
    const snap = wiring.snapshot()
    const actions = dispatchKeyboardEvent(snap, { input, key: key as any, name })
    // Dialog handling has a side-effect on dialogNavRef cleanup that App.tsx
    // owns; we surface a reset hint when no pending dialog is active.
    if (!snap.pendingDialog) wiring.resetDialogNavigator()
    for (const action of actions) apply(action, { input, key, name })
  })
}
