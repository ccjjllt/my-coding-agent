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
export { defaultTheme, monoTheme, applyTheme, getTheme, listThemeNames } from './theme'
