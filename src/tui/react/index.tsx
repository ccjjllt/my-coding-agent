// ============================================================
// index.tsx — Chovy TUI React 入口（esbuild 编译入口）
//
// bin/tui.mjs 加载编译产物 dist/tui/index.mjs，调用 render() 启动。
// 这里只做"把 React 树挂到 Ink 渲染器"，所有引擎装配在 useChovyEngine 内。
// ============================================================

import React from 'react'
import { render } from 'ink'
import { ChovyApp } from './components/App'

export interface RenderOptions {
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
}

/** 启动 Chovy TUI（由 bin/tui.mjs 调用）。返回 Ink 实例。 */
export function startTUI(options: RenderOptions) {
  return render(React.createElement(ChovyApp, options), {
    exitOnCtrlC: false,
  })
}

export { ChovyApp } from './components/App'
export { HelpDialog, buildHelpGroups, clampHelpScroll, flattenHelpRows, getVisibleHelpRows } from './components/dialogs/HelpDialog'
export { ReactAppShim } from './engineBridge'
export { buildModelPickerOptions, buildSessionPickerOptions } from './useChovyEngine'
export { acceptSuggestion, detectCommandTrigger, emptySuggestion, moveSuggestionSelection, resolveInputSuggestion } from './autocomplete'
export { applyPromptKey, clampPromptCursor, codePointOffsetToStringIndex, createPromptEditorState, deletePromptBackward, deletePromptForward, deletePromptToLineEnd, deletePromptToLineStart, deletePromptWordBackward, deletePromptWordForward, insertPromptText, movePromptCursor, movePromptDown, movePromptLineEnd, movePromptLineStart, movePromptUp, movePromptWordBackward, movePromptWordForward, promptTextLength, splitPromptAtCursor } from './promptEditor'
export { formatOmittedLines, normalizeDisplayLineLimit, sliceDisplayLines, splitDisplayLines } from './messageContent'
export { buildTimelineItems, clampMessageScroll, getVisibleTimelineItems } from './messageWindow'
export { addPromptHistoryEntry, createPromptHistoryState, navigatePromptHistory, normalizePromptHistoryLimit, recordPromptHistory, resetPromptHistoryNavigation } from './promptHistory'
export { buildBuiltinSidebarSections, formatCost, mergeSidebarSections, truncateSidebarValue } from './sidebar'
export { buildStatusLineView, fitStatusCells, formatStatusCost, formatStatusTokens, normalizeStatusPercent, truncateStatusValue } from './statusLine'
export { buildHeaderView, buildPromptHintView } from './frameChrome'
export { defaultTheme, monoTheme, applyTheme, getTheme, listThemeNames } from './theme'
export { filterPickerIndices, pickerSelectedOriginalIndex, pickerFilteredIndex } from './pickerFilter'
export { dispatchKeyboardEvent } from './keyboard'
