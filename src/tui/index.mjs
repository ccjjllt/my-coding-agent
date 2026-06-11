// ============================================================
// TUI 模块 — 统一导出
// ============================================================

// 核心组件
export { Component, Container, Text, Border } from './core/index.mjs'
export { Style, Logo, Spinner, StatusBar, Dialog, Message, Diff } from './core/styled.mjs'

// 应用
export { TUIApp, AppState } from './app/index.mjs'

// 原有组件（向后兼容）
export { ScreenManager } from './ScreenManager.mjs'
export { InputBox } from './InputBox.mjs'
export { FileReference } from './FileReference.mjs'
export { ShellExecutor } from './ShellExecutor.mjs'
export { SlashCommands } from './SlashCommands.mjs'
export { KeybindManager } from './KeybindManager.mjs'
export { TUIConfig } from './TUIConfig.mjs'

// 旧版控制器（向后兼容）
export { TUIController, Mode } from './TUIController.mjs'
