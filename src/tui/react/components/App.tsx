// ============================================================
// App.tsx — Chovy TUI 主应用组件
//
// 装配：useChovyEngine（引擎桥） + 全局键盘 + 各渲染区。
// 键盘优先级：Dialog > Suggestions > 全局快捷键 > 输入框。
// ============================================================

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { render, Box, Text, useApp, useInput, useStdout } from 'ink'
import { useChovyEngine } from '../useChovyEngine'
import { getTheme, applyTheme, listThemeNames } from '../theme'
import { MessageList } from './MessageList'
import { PromptInput } from './PromptInput'
import { StatusLine } from './StatusLine'
import { Spinner } from './Spinner'
import { DialogBox, createDialogNavigator } from './DialogBox'
import { Toasts } from './Toasts'
import { Header } from './Header'
import { Mascot } from './Mascot'
import { HelpDialog } from './dialogs/HelpDialog'
import { ThemeDialog } from './dialogs/ThemeDialog'
import { useInputState } from '../hooks/useInputState'

export function ChovyApp(props: {
  cwd: string
  model: string
  provider: { name: string; id?: string } | null
  mode: string
  permissionMode: string
  version: string
}) {
  const engine = useChovyEngine(props)
  const { state, toasts, picker } = engine
  const t = getTheme()
  const app = useApp()
  const { stdout } = useStdout()
  const width = Math.max(60, stdout.columns || 100)

  const inputState = useInputState('')
  const dialogNavRef = useRef<ReturnType<typeof createDialogNavigator> | null>(null)
  // Phase 4b：交互式选择器内部选择索引
  const [pickerIndex, setPickerIndex] = useState(0)

  // 全局键盘
  useInput((input, key) => {
    // 0. 交互式选择器（model/theme/session）优先（最高优先级模态）
    if (picker) {
      if (picker.kind === 'help') {
        // help 是纯展示，任意键关闭
        if (key.return || key.name === 'escape' || input === 'q') engine.resolvePicker(null)
        return
      }
      if (key.name === 'escape') { setPickerIndex(0); engine.resolvePicker(null); return }
      const list = picker.kind === 'theme' ? listThemeNames() : []
      const maxIdx = picker.kind === 'theme' ? list.length - 1 : 5
      if (key.upArrow) { setPickerIndex((i) => Math.max(0, i - 1)); return }
      if (key.downArrow) { setPickerIndex((i) => Math.min(maxIdx, i + 1)); return }
      if (key.return) {
        const value = picker.kind === 'theme' ? list[pickerIndex] : null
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
      dialogNavRef.current.handleKey({ name: key.return ? 'return' : key.name, char: input })
      return
    }
    if (state.pendingDialog === null) dialogNavRef.current = null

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
        inputState.clear()
      }
      return
    }

    // 6. 普通输入
    inputState.handleInput({
      name: key.name,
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

  return (
    <Box flexDirection="column" width={width}>
      {/* Header（iOS 简约：品牌 + 版本 + 分隔线） */}
      <Header version={props.version} runtime={state.runtime} />

      {/* 消息流 */}
      <MessageList
        messages={state.messages}
        liveAssistant={state.liveAssistant}
        liveThinking={state.liveThinking}
        width={width}
      />

      {/* Toasts */}
      <Toasts toasts={toasts} />

      {/* Phase 4b：交互式选择器（model/theme/session/help）—— 模态覆盖层 */}
      {picker ? (
        <Box marginTop={1}>
          {picker.kind === 'help' ? <HelpDialog /> : null}
          {picker.kind === 'theme' ? (
            <ThemeDialog
              currentTheme={state.runtime.model ? 'terminal' : 'terminal'}
              onSelect={(name) => { applyTheme(name); engine.resolvePicker(name) }}
              onResolve={(r) => engine.resolvePicker(r)}
            />
          ) : null}
          {picker.kind === 'model' ? (
            <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
              <Text color={t.brand.hex()} bold>Select Model</Text>
              <Text color={t.muted.hex()}>Use /model &lt;name&gt; to switch directly.</Text>
              <Text color={t.dim.hex()} marginTop={1}>Enter the model or provider keyword, then send.</Text>
            </Box>
          ) : null}
          {picker.kind === 'session' ? (
            <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
              <Text color={t.brand.hex()} bold>Recent Sessions</Text>
              <Text color={t.muted.hex()}>Use /sessions to list, /resume &lt;id&gt; to resume.</Text>
            </Box>
          ) : null}
        </Box>
      ) : null}

      {/* 吉祥物（空闲且无对话框/选择器时显示，场景联动状态） */}
      {!state.pendingDialog && !picker && state.metrics.toolsRunning === 0 && !state.liveAssistant ? (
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

      {/* 输入框 */}
      <PromptInput
        onSubmit={engine.submit}
        onCommand={engine.command}
        mode={state.runtime.mode}
        permissionMode={state.runtime.permissionMode}
      />

      {/* 状态栏 */}
      <StatusLine metrics={state.metrics} runtime={state.runtime} />
    </Box>
  )
}
