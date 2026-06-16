// ============================================================
// App.tsx — Chovy TUI 主应用组件
//
// 装配：useChovyEngine（引擎桥） + 全局键盘 + 各渲染区。
// 键盘优先级：Dialog > Suggestions > 全局快捷键 > 输入框。
// ============================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Box, useApp, useInput, useStdout } from 'ink'
import { useChovyEngine } from '../useChovyEngine'
import { getTheme, listThemeNames } from '../theme'
import { MessageList } from './MessageList'
import { PromptInput } from './PromptInput'
import { StatusLine } from './StatusLine'
import { Spinner } from './Spinner'
import { DialogBox, createDialogNavigator } from './DialogBox'
import { Toasts } from './Toasts'
import { Header } from './Header'
import { Mascot } from './Mascot'
import { SuggestionList } from './SuggestionList'
import { SidebarPanel } from './SidebarPanel'
import { HelpDialog, buildHelpGroups, clampHelpScroll, flattenHelpRows } from './dialogs/HelpDialog'
import { ThemeDialog } from './dialogs/ThemeDialog'
import { ModelDialog } from './dialogs/ModelDialog'
import { SessionListDialog } from './dialogs/SessionListDialog'
import { useInputState } from '../hooks/useInputState'
import { acceptSuggestion, emptySuggestion, moveSuggestionSelection, resolveInputSuggestion } from '../autocomplete'
import { buildBuiltinSidebarSections, mergeSidebarSections } from '../sidebar'
import { clampMessageScroll } from '../messageWindow'
import { codePointOffsetToStringIndex } from '../promptEditor'

function pickerOptionValue(picker: { kind: string; options?: any[] } | null, index: number) {
  if (!picker) return null
  if (picker.kind === 'theme') return listThemeNames()[index] || null
  const item = picker.options?.[index]
  return item?.value || item?.id || null
}

function pickerOptionCount(picker: { kind: string; options?: any[] } | null) {
  if (!picker) return 0
  if (picker.kind === 'theme') return listThemeNames().length
  return picker.options?.length || 0
}

function inputKeyName(input: string, key: Record<string, any>) {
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

export function ChovyApp(props: {
  cwd: string
  model: string
  provider: { name: string; id?: string } | null
  initialInput?: string
  resolved?: unknown
  config?: Record<string, unknown>
  args?: Record<string, unknown>
  mode: string
  permissionMode: string
  version: string
}) {
  const inputState = useInputState(props.initialInput || '')
  const inputTextRef = useRef('')
  inputTextRef.current = inputState.text
  const appendPromptText = useCallback((incoming: string, options: { submit?: boolean } = {}) => {
    const value = String(incoming || '')
    const current = inputTextRef.current
    const next = current.trim() ? `${current} ${value}` : value
    inputTextRef.current = options.submit ? '' : next
    inputState.setText(inputTextRef.current)
    return next
  }, [inputState.setText])
  const engine = useChovyEngine({ ...props, onAppendPrompt: appendPromptText })
  const { state, toasts, picker } = engine
  const t = getTheme()
  const app = useApp()
  const { stdout } = useStdout()
  const width = Math.max(60, stdout.columns || 100)
  const height = Math.max(20, stdout.rows || 32)

  const dialogNavRef = useRef<ReturnType<typeof createDialogNavigator> | null>(null)
  const autocompleteRef = useRef<{ slash: any; fileRef: any }>({ slash: null, fileRef: null })
  const suggestionSeqRef = useRef(0)
  // Phase 4b：交互式选择器内部选择索引
  const [pickerIndex, setPickerIndex] = useState(0)
  const [helpScroll, setHelpScroll] = useState(0)
  const [autocompleteReady, setAutocompleteReady] = useState(false)
  const [suggestion, setSuggestion] = useState(emptySuggestion)
  const helpGroups = useMemo(() => buildHelpGroups(), [])
  const helpRowCount = useMemo(() => flattenHelpRows(helpGroups).length, [helpGroups])
  const helpViewportRows = Math.max(8, Math.min(28, height - 11))
  const messageViewportItems = Math.max(5, Math.min(24, height - 13))
  const messageContentLines = Math.max(6, Math.min(24, height - 14))
  const timelineItemCount = state.messages.length + (state.liveThinking ? 1 : 0) + (state.liveAssistant ? 1 : 0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      // @ts-ignore .mjs modules are bundled by the TUI build.
      const slashMod = await import('../../SlashCommands.mjs')
      // @ts-ignore
      const fileMod = await import('../../FileReference.mjs')
      if (cancelled) return
      autocompleteRef.current = {
        slash: new slashMod.SlashCommands(),
        fileRef: new fileMod.FileReference(props.cwd),
      }
      setAutocompleteReady(true)
    })()
    return () => {
      cancelled = true
      autocompleteRef.current = { slash: null, fileRef: null }
      setAutocompleteReady(false)
    }
  }, [props.cwd])

  useEffect(() => {
    const seq = ++suggestionSeqRef.current
    if (!autocompleteReady || picker || state.pendingDialog) {
      setSuggestion(emptySuggestion)
      return
    }
    const { slash, fileRef } = autocompleteRef.current
    ;(async () => {
      const cursorPos = codePointOffsetToStringIndex(inputState.text, inputState.cursor)
      const next = await resolveInputSuggestion(inputState.text, { slash, fileRef, cursorPos })
      if (seq === suggestionSeqRef.current) setSuggestion(next)
    })()
  }, [autocompleteReady, inputState.text, inputState.cursor, picker, state.pendingDialog])

  useEffect(() => {
    if (!picker) {
      setPickerIndex(0)
      setHelpScroll(0)
      return
    }
    if (picker.kind === 'theme') {
      setPickerIndex(Math.max(0, listThemeNames().indexOf(state.theme || 'terminal')))
      return
    }
    const current = picker.options?.findIndex((item: any) => item.current) ?? -1
    setPickerIndex(current >= 0 ? current : 0)
  }, [picker, state.theme])

  // 全局键盘
  useInput((input, key) => {
    const keyName = inputKeyName(input, key as any)
    // 0. 交互式选择器（model/theme/session）优先（最高优先级模态）
    if (picker) {
      if (picker.kind === 'help') {
        const scrollHelp = (delta: number) => {
          setHelpScroll((current) => clampHelpScroll(current + delta, helpRowCount, helpViewportRows))
        }
        if (key.return || keyName === 'escape' || input === 'q') engine.resolvePicker(null)
        else if (key.upArrow || keyName === 'up') scrollHelp(-1)
        else if (key.downArrow || keyName === 'down') scrollHelp(1)
        else if ((key as any).pageUp || keyName === 'pageup') scrollHelp(-helpViewportRows)
        else if ((key as any).pageDown || keyName === 'pagedown' || input === ' ') scrollHelp(helpViewportRows)
        else if (keyName === 'home') setHelpScroll(0)
        else if (keyName === 'end') setHelpScroll(clampHelpScroll(helpRowCount, helpRowCount, helpViewportRows))
        return
      }
      if (keyName === 'escape') { setPickerIndex(0); engine.resolvePicker(null); return }
      const maxIdx = Math.max(0, pickerOptionCount(picker) - 1)
      if (key.upArrow) { setPickerIndex((i) => Math.max(0, i - 1)); return }
      if (key.downArrow) { setPickerIndex((i) => Math.min(maxIdx, i + 1)); return }
      if (key.return) {
        const value = pickerOptionValue(picker, pickerIndex)
        setPickerIndex(0)
        engine.resolvePicker(value)
        return
      }
      return
    }

    // 1. 对话框激活时优先处理
    if (state.pendingDialog) {
      if (!dialogNavRef.current) {
        dialogNavRef.current = createDialogNavigator(state.pendingDialog, engine.resolveDialog)
      }
      dialogNavRef.current.handleKey({ name: key.return ? 'return' : keyName, char: input })
      return
    }
    if (state.pendingDialog === null) dialogNavRef.current = null

    // 2. Suggestions：slash commands and @file references.
    if (suggestion.visible) {
      if (keyName === 'escape') {
        setSuggestion(emptySuggestion)
        return
      }
      if (key.upArrow || keyName === 'up') {
        setSuggestion((current) => moveSuggestionSelection(current, -1))
        return
      }
      if (key.downArrow || keyName === 'down') {
        setSuggestion((current) => moveSuggestionSelection(current, 1))
        return
      }
      if (key.tab || keyName === 'tab' || (key.return && suggestion.type === 'command')) {
        const next = acceptSuggestion(inputState.text, suggestion)
        inputTextRef.current = next
        inputState.setText(next)
        setSuggestion(emptySuggestion)
        return
      }
    }

    if (key.upArrow || keyName === 'up') {
      if (inputState.isAtStart() && inputState.recallPrevious()) {
        setSuggestion(emptySuggestion)
        return
      }
      inputState.handleInput({ name: 'up' })
      return
    }
    if (key.downArrow || keyName === 'down') {
      if (inputState.isAtEnd() && inputState.recallNext()) {
        setSuggestion(emptySuggestion)
        return
      }
      inputState.handleInput({ name: 'down' })
      return
    }
    if ((key as any).pageUp || keyName === 'pageup') {
      engine.setScrollOffset(clampMessageScroll(state.scrollOffset + messageViewportItems, timelineItemCount, messageViewportItems))
      return
    }
    if ((key as any).pageDown || keyName === 'pagedown') {
      engine.setScrollOffset(clampMessageScroll(state.scrollOffset - messageViewportItems, timelineItemCount, messageViewportItems))
      return
    }

    // 2. Ctrl+C / Ctrl+D 退出
    if (key.ctrl && (input === 'c' || input === 'd')) {
      engine.exit()
      setTimeout(() => app.exit(), 50)
      return
    }
    // 3. Ctrl+L 清屏（清消息）
    if (key.ctrl && input === 'l') {
      // 清屏：让 Ink 重绘
      stdout.write('\x1b[2J\x1b[H')
      return
    }
    // 4. PgUp/PgDn 滚动（终端原生回卷，这里不处理）

    // 5. 输入框
    if (key.return && !key.shift) {
      const text = inputState.text
      if (text.trim()) {
        if (text.trimStart().startsWith('/')) {
          const v = text.trim()
          const space = v.indexOf(' ')
          const command = space > 0 ? v.slice(1, space) : v.slice(1)
          const args = space > 0 ? v.slice(space + 1).trim() : ''
          engine.command({ command, args })
        } else {
          engine.submit(text)
        }
        inputState.commitHistory(text)
        inputTextRef.current = ''
        inputState.clear()
        setSuggestion(emptySuggestion)
      }
      return
    }

    // 6. 普通输入
    inputState.handleInput({
      name: keyName,
      char: input,
      ctrl: key.ctrl,
      shift: key.shift,
      alt: key.alt,
      meta: key.meta,
    })
  })

  const isBusy = state.metrics.toolsRunning > 0 || !!state.liveAssistant
  const spinnerMsg = state.metrics.toolsRunning > 0
    ? (state.metrics.lastEvent || 'Working...')
    : state.liveAssistant ? 'Generating response'
    : state.metrics.lastEvent
  const sidebarWidth = width >= 116 ? Math.min(34, Math.max(28, Math.floor(width * 0.28))) : 0
  const mainWidth = sidebarWidth ? Math.max(60, width - sidebarWidth - 2) : width
  const sidebarSections = sidebarWidth
    ? mergeSidebarSections(buildBuiltinSidebarSections({
      runtime: state.runtime,
      metrics: state.metrics,
      toolEvents: state.toolEvents,
    }), state.sidebarSections || [])
    : []

  return (
    <Box flexDirection="column" width={width}>
      {/* Header（iOS 简约：品牌 + 版本 + 分隔线） */}
      <Header version={props.version} runtime={state.runtime} width={width} />

      <Box flexDirection="row" width={width}>
        <Box flexDirection="column" width={mainWidth}>

      {/* 消息流 */}
      <MessageList
        messages={state.messages}
        liveAssistant={state.liveAssistant}
        liveThinking={state.liveThinking}
        width={mainWidth}
        maxItems={messageViewportItems}
        maxContentLines={messageContentLines}
        scrollOffset={state.scrollOffset}
      />

      {/* Toasts */}
      <Toasts toasts={toasts} />

      {/* Phase 4b：交互式选择器（model/theme/session/help）—— 模态覆盖层 */}
      {picker ? (
        <Box marginTop={1}>
          {picker.kind === 'help' ? (
            <HelpDialog
              width={mainWidth}
              maxRows={helpViewportRows}
              scrollOffset={helpScroll}
              groups={helpGroups}
            />
          ) : null}
          {picker.kind === 'theme' ? (
            <ThemeDialog
              currentTheme={state.theme || 'terminal'}
              selectedIndex={pickerIndex}
            />
          ) : null}
          {picker.kind === 'model' ? (
            <ModelDialog options={(picker.options || []) as any} selectedIndex={pickerIndex} />
          ) : null}
          {picker.kind === 'session' ? (
            <SessionListDialog sessions={(picker.options || []) as any} selectedIndex={pickerIndex} />
          ) : null}
        </Box>
      ) : null}

      {/* 吉祥物（空闲且无对话框/选择器时显示，场景联动状态） */}
      {!state.pendingDialog && !picker && !suggestion.visible && state.metrics.toolsRunning === 0 && !state.liveAssistant ? (
        <Box marginTop={1}>
          <Mascot scene={state.state === 'thinking' ? 'thinking' : 'idle'} />
        </Box>
      ) : null}

      {/* 对话框（模态） */}
      {state.pendingDialog ? (
        <Box marginTop={1}>
          <DialogBox request={state.pendingDialog} onResolve={engine.resolveDialog} />
        </Box>
      ) : null}

      {/* Spinner */}
      <Spinner message={spinnerMsg} active={isBusy} />

      <SuggestionList suggestion={suggestion} />

      {/* 输入框 */}
      <PromptInput
        text={inputState.text}
        cursor={inputState.cursor}
        width={mainWidth}
        mode={state.runtime.mode}
        permissionMode={state.runtime.permissionMode}
      />

      {/* 状态栏 */}
      <StatusLine metrics={state.metrics} runtime={state.runtime} width={mainWidth} />
        </Box>
        {sidebarWidth ? <SidebarPanel sections={sidebarSections} width={sidebarWidth} /> : null}
      </Box>
    </Box>
  )
}
