// React prompt input state for the Ink TUI.
// App owns submission; this hook owns cursor-aware editing and prompt history.

import { useState, useCallback, useRef } from 'react'
import {
  applyPromptKey,
  createPromptEditorState,
  insertPromptText,
  promptTextLength,
  type PromptEditorState,
  type PromptInputKey,
} from '../promptEditor'
import {
  createPromptHistoryState,
  navigatePromptHistory,
  recordPromptHistory,
  resetPromptHistoryNavigation,
  type PromptHistoryState,
} from '../promptHistory'

export function useInputState(initial = '') {
  const initialText = String(initial || '')
  const initialEditor = createPromptEditorState(initialText)
  const [editor, setEditorState] = useState<PromptEditorState>(initialEditor)
  const [history, setHistory] = useState<string[]>([])
  const editorRef = useRef<PromptEditorState>(initialEditor)
  const historyStateRef = useRef<PromptHistoryState>(createPromptHistoryState())

  const applyEditor = useCallback((next: PromptEditorState, options: { resetHistory?: boolean } = {}) => {
    const value = createPromptEditorState(next.text, next.cursor)
    editorRef.current = value
    setEditorState(value)
    if (options.resetHistory !== false && historyStateRef.current.index !== null) {
      historyStateRef.current = resetPromptHistoryNavigation(historyStateRef.current)
    }
  }, [])

  const setText = useCallback((next: string, cursor = promptTextLength(next)) => {
    applyEditor(createPromptEditorState(next, cursor))
  }, [applyEditor])

  const append = useCallback((delta: string) => {
    applyEditor(insertPromptText(editorRef.current, String(delta || '')))
  }, [applyEditor])

  const backspace = useCallback(() => {
    const result = applyPromptKey(editorRef.current, { name: 'backspace' })
    applyEditor(result.state)
  }, [applyEditor])

  const clear = useCallback(() => {
    setText('', 0)
  }, [setText])

  const commitHistory = useCallback((entry = editorRef.current.text) => {
    const next = recordPromptHistory(historyStateRef.current, entry)
    historyStateRef.current = next
    setHistory(next.entries)
  }, [])

  const recallHistory = useCallback((direction: -1 | 1) => {
    const next = navigatePromptHistory(historyStateRef.current, editorRef.current.text, direction)
    historyStateRef.current = next.state
    setHistory(next.state.entries)
    if (!next.changed) return false
    const cursor = direction < 0 ? 0 : promptTextLength(next.text)
    applyEditor(createPromptEditorState(next.text, cursor), { resetHistory: false })
    return true
  }, [applyEditor])

  const handleInput = useCallback((key: PromptInputKey): boolean => {
    const result = applyPromptKey(editorRef.current, key)
    if (!result.handled) return false
    applyEditor(result.state)
    return true
  }, [applyEditor])

  const isAtStart = useCallback(() => editorRef.current.cursor <= 0, [])
  const isAtEnd = useCallback(() => editorRef.current.cursor >= promptTextLength(editorRef.current.text), [])

  return {
    text: editor.text,
    cursor: editor.cursor,
    setText,
    append,
    backspace,
    clear,
    handleInput,
    commitHistory,
    recallPrevious: () => recallHistory(-1),
    recallNext: () => recallHistory(1),
    isAtStart,
    isAtEnd,
    history,
  }
}
