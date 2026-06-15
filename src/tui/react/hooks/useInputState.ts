// ============================================================
// useInputState.ts — 输入框状态 hook（多行文本编辑）
//
// D1 修复：与旧 ScreenManager 不同，这里不解析原始字节，
// Ink 的 useInput 已正确处理 UTF-8 多字节字符（中文输入不损坏）。
// ============================================================

import { useState, useCallback } from 'react'

export function useInputState(initial = '') {
  const [text, setText] = useState(initial)

  const append = useCallback((delta: string) => {
    setText((prev) => prev + delta)
  }, [])

  const backspace = useCallback(() => {
    setText((prev) => prev.slice(0, -1))
  }, [])

  const clear = useCallback(() => setText(''), [])

  /** 由 App.useInput 调用：处理一个按键事件。
   * 返回 true 表示已消费该键（不再向上冒泡）。 */
  const handleInput = useCallback((key: {
    name?: string
    char?: string
    ctrl?: boolean
    shift?: boolean
    meta?: boolean
    alt?: boolean
    paste?: string
  }): boolean => {
    // 粘贴（多字符）
    if (key.paste) {
      setText((prev) => prev + key.paste)
      return true
    }
    // 普通字符
    if (key.char && !key.ctrl && !key.alt && !key.meta) {
      setText((prev) => prev + key.char)
      return true
    }
    if (key.name === 'backspace' && !key.ctrl) {
      setText((prev) => prev.slice(0, -1))
      return true
    }
    // Ctrl+J / Shift+Enter 换行
    if ((key.name === 'j' && key.ctrl) || (key.name === 'return' && key.shift)) {
      setText((prev) => prev + '\n')
      return true
    }
    // Ctrl+U 清行
    if (key.name === 'u' && key.ctrl) {
      setText('')
      return true
    }
    return false
  }, [])

  return { text, setText, append, backspace, clear, handleInput }
}
