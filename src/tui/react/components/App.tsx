// ============================================================
// App.tsx — Chovy TUI 主应用组件
//
// 装配：useChovyEngine（引擎桥） + 全局键盘 + 各渲染区。
// 键盘优先级：Dialog > Suggestions > 全局快捷键 > 输入框。
// ============================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Box, useApp, useStdout } from 'ink'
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
import { useTUIKeyboard } from '../hooks/useTUIKeyboard'
import { acceptSuggestion, emptySuggestion, moveSuggestionSelection, resolveInputSuggestion } from '../autocomplete'
import { filterPickerIndices, pickerSelectedOriginalIndex } from '../pickerFilter'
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
  // Type-ahead query for Model/Session/Theme picker (O5)
  const [pickerQuery, setPickerQuery] = useState('')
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
      setPickerQuery('')
      setHelpScroll(0)
      return
    }
    if (picker.kind === 'theme') {
      setPickerIndex(Math.max(0, listThemeNames().indexOf(state.theme || 'terminal')))
      setPickerQuery('')
      return
    }
    const current = picker.options?.findIndex((item: any) => item.current) ?? -1
    setPickerIndex(current >= 0 ? current : 0)
    setPickerQuery('')
  }, [picker, state.theme])

  // Global keyboard — see src/tui/react/keyboard.ts for the priority chain.
  useTUIKeyboard({
    snapshot: () => ({
      picker: picker ? { kind: picker.kind as any } : null,
      pickerQuery,
      pendingDialog: !!state.pendingDialog,
      suggestion: { visible: suggestion.visible, type: suggestion.type },
      isAtStart: inputState.isAtStart(),
      isAtEnd: inputState.isAtEnd(),
      text: inputState.text,
    }),
    helpRowCount,
    helpViewportRows,
    setHelpScroll: (next) => setHelpScroll((current) => next(current)),
    picker: picker as any,
    pickerIndex,
    pickerQuery,
    setPickerIndex: (next) => {
      if (typeof next === 'function') setPickerIndex((current) => (next as any)(current))
      else setPickerIndex(next as number)
    },
    setPickerQuery: (next) => {
      if (typeof next === 'function') setPickerQuery((current) => (next as any)(current))
      else setPickerQuery(next as string)
    },
    resolvePicker: engine.resolvePicker,
    pickerOptionValue,
    dialogHandleKey: (event) => {
      if (!dialogNavRef.current && state.pendingDialog) {
        dialogNavRef.current = createDialogNavigator(state.pendingDialog as any, engine.resolveDialog)
      }
      dialogNavRef.current?.handleKey(event)
    },
    resetDialogNavigator: () => { dialogNavRef.current = null },
    suggestion,
    setSuggestion,
    inputState,
    inputTextRef,
    scrollOffset: state.scrollOffset,
    setScrollOffset: engine.setScrollOffset,
    messageViewportItems,
    timelineItemCount,
    submit: engine.submit,
    command: engine.command,
    exit: engine.exit,
    appExit: () => app.exit(),
    clearScreen: () => stdout.write('\x1b[2J\x1b[H'),
  })

  const isBusy = state.metrics.toolsRunning > 0 || !!state.liveAssistant
  const spinnerMsg = state.metrics.toolsRunning > 0
    ? (state.metrics.lastEvent || 'Working...')
    : state.liveAssistant ? 'Generating response'
    : state.metrics.lastEvent
  const sidebarWidth = width >= 90 ? Math.min(34, Math.max(26, Math.floor(width * 0.28))) : 0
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
          {picker.kind === 'theme' ? (() => {
            const themeNames = listThemeNames()
            const filtered = filterPickerIndices(themeNames, pickerQuery)
            const visible = filtered.length > 0 || !pickerQuery ? (pickerQuery ? filtered.map((i) => themeNames[i]) : themeNames) : []
            return (
              <ThemeDialog
                currentTheme={state.theme || 'terminal'}
                selectedIndex={pickerIndex}
                names={visible}
                query={pickerQuery}
              />
            )
          })() : null}
          {picker.kind === 'model' ? (() => {
            const opts = (picker.options || []) as any[]
            const filtered = filterPickerIndices(opts, pickerQuery)
            const visible = pickerQuery ? filtered.map((i) => opts[i]) : opts
            return (
              <ModelDialog options={visible} selectedIndex={pickerIndex} query={pickerQuery} />
            )
          })() : null}
          {picker.kind === 'session' ? (() => {
            const opts = (picker.options || []) as any[]
            const filtered = filterPickerIndices(opts, pickerQuery)
            const visible = pickerQuery ? filtered.map((i) => opts[i]) : opts
            return (
              <SessionListDialog sessions={visible} selectedIndex={pickerIndex} query={pickerQuery} />
            )
          })() : null}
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
