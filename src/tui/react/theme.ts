// ============================================================
// theme.ts — Chovy TUI 配色主题
//
// iOS 简约风 + ClaudeCode 交互风格：
//   - 低饱和、高可读的系统色板（参考 iOS system colors）
//   - 16 色安全回退（所有颜色同时提供 256 色码，纯文本终端仍可读）
//   - 统一圆角 box 字符、留白常量、消息分组间距
//
// 通过 chalk 应用；chalk 自动检测终端颜色能力并降级。
// ============================================================

import chalk, { type ChalkInstance } from 'chalk'

chalk.level = Math.max(chalk.level, 2)

function inkColor(instance: ChalkInstance, color: string): ChalkInstance {
  const originalHex = instance.hex.bind(instance)
  return new Proxy(instance, {
    get(target, prop) {
      if (prop === 'hex') {
        return (nextColor?: string) => nextColor === undefined ? color : originalHex(nextColor)
      }
      return Reflect.get(target, prop, target)
    },
  }) as ChalkInstance
}

// 强制启用 chalk（TUI 始终在交互式终端，渲染到 Ink 的 stdout）
chalk.level = Math.max(chalk.level, 2)

/**
 * 主题色板。每个语义色对应一个 chalk 实例。
 * 色 ID 走 256 色（\x1b[38;5;Nm），在 16 色终端由 chalk 自动降级。
 */
export interface Theme {
  // 品牌与高亮
  brand: ChalkInstance           // Chovy 品牌色（iOS systemCyan）
  brandBold: ChalkInstance
  accent: ChalkInstance          // 强调（iOS systemBlue）
  // 文本层级
  text: ChalkInstance            // 正文
  dim: ChalkInstance             // 次要/元信息
  muted: ChalkInstance           // 占位/提示
  // 语义色
  success: ChalkInstance         // iOS systemGreen
  warning: ChalkInstance         // iOS systemOrange
  danger: ChalkInstance          // iOS systemRed
  info: ChalkInstance            // iOS systemBlue
  // 角色
  user: ChalkInstance            // 用户消息
  assistant: ChalkInstance       // 助手消息
  system: ChalkInstance          // 系统消息
  // 结构
  border: ChalkInstance          // box 边框
  borderDim: ChalkInstance       // 次要边框
}

/** 默认主题：iOS 简约暗色风（与 ClaudeCode 终端观感对齐）。 */
export const defaultTheme: Theme = {
  brand:      inkColor(chalk.hex('#32ADE6'), '#32ADE6'),   // iOS systemCyan
  brandBold:  inkColor(chalk.hex('#32ADE6').bold, '#32ADE6'),
  accent:     inkColor(chalk.hex('#0A84FF'), '#0A84FF'),   // iOS systemBlue
  text:       inkColor(chalk.hex('#E5E5E7'), '#E5E5E7'),   // iOS label
  dim:        inkColor(chalk.hex('#8E8E93'), '#8E8E93'),   // iOS secondaryLabel
  muted:      inkColor(chalk.hex('#636366'), '#636366'),   // iOS tertiaryLabel
  success:    inkColor(chalk.hex('#30D158'), '#30D158'),   // iOS systemGreen
  warning:    inkColor(chalk.hex('#FF9F0A'), '#FF9F0A'),   // iOS systemOrange
  danger:     inkColor(chalk.hex('#FF453A'), '#FF453A'),   // iOS systemRed
  info:       inkColor(chalk.hex('#0A84FF'), '#0A84FF'),   // iOS systemBlue
  user:       inkColor(chalk.hex('#30D158').bold, '#30D158'),
  assistant:  inkColor(chalk.hex('#32ADE6').bold, '#32ADE6'),
  system:     inkColor(chalk.hex('#8E8E93').bold, '#8E8E93'),
  border:     inkColor(chalk.hex('#48484A'), '#48484A'),   // iOS separator
  borderDim:  inkColor(chalk.hex('#3A3A3C'), '#3A3A3C'),
}

/** 单色主题（无颜色能力终端回退，仅用 bold/dim 区分层级）。 */
export const monoTheme: Theme = {
  brand:      inkColor(chalk.white, '#FFFFFF'),
  brandBold:  inkColor(chalk.white.bold, '#FFFFFF'),
  accent:     inkColor(chalk.white.bold, '#FFFFFF'),
  text:       inkColor(chalk.white, '#FFFFFF'),
  dim:        inkColor(chalk.gray, '#8E8E93'),
  muted:      inkColor(chalk.gray.dim, '#636366'),
  success:    inkColor(chalk.white.bold, '#FFFFFF'),
  warning:    inkColor(chalk.white.bold, '#FFFFFF'),
  danger:     inkColor(chalk.white.bold, '#FFFFFF'),
  info:       inkColor(chalk.white, '#FFFFFF'),
  user:       inkColor(chalk.white.bold, '#FFFFFF'),
  assistant:  inkColor(chalk.white.bold, '#FFFFFF'),
  system:     inkColor(chalk.gray.bold, '#8E8E93'),
  border:     inkColor(chalk.gray, '#8E8E93'),
  borderDim:  inkColor(chalk.gray.dim, '#636366'),
}

/** 主题注册表（对标 chovy 旧版 terminal/mono/contrast 三主题）。 */
export const THEMES: Record<string, Theme> = {
  terminal: defaultTheme,
  ios: defaultTheme,
  dark: defaultTheme,
  mono: monoTheme,
  gray: monoTheme,
  contrast: {
    ...defaultTheme,
    text: inkColor(chalk.whiteBright, '#FFFFFF'),
    dim: inkColor(chalk.white, '#FFFFFF'),
    muted: inkColor(chalk.gray, '#8E8E93'),
    brand: inkColor(chalk.cyanBright, '#32ADE6'),
    brandBold: inkColor(chalk.cyanBright.bold, '#32ADE6'),
  },
}

const THEME_ALIASES: Record<string, string> = {
  default: 'terminal',
  classic: 'terminal',
  grey: 'mono',
  monochrome: 'mono',
  'high-contrast': 'contrast',
  highcontrast: 'contrast',
}

/** 归一化主题名（处理别名）。 */
export function normalizeThemeName(name?: string): string {
  const key = String(name ?? 'terminal').trim().toLowerCase()
  return THEME_ALIASES[key] ?? key
}

/** 列出可用主题名。 */
export function listThemeNames(): string[] {
  return Object.keys(THEMES)
}

/** 当前激活主题（运行时可切换）。 */
let activeTheme: Theme = defaultTheme
let activeThemeName = 'terminal'

/** 应用一个主题；返回归一化名，失败返回 null。 */
export function applyTheme(name?: string): string | null {
  const key = normalizeThemeName(name)
  if (!THEMES[key]) return null
  activeTheme = THEMES[key]
  activeThemeName = key
  return key
}

/** 获取当前主题。 */
export function getTheme(): Theme {
  return activeTheme
}

/** 获取当前主题名。 */
export function getThemeName(): string {
  return activeThemeName
}

// ============================================================
// 结构常量：圆角 box 字符、留白、间距（iOS 简约风）
// ============================================================

/** 圆角 box 字符集（对标 ClaudeCode 的 ╭─╮ 观感）。 */
export const ROUND_BOX = {
  topLeft: '╭',
  topRight: '╮',
  bottomLeft: '╰',
  bottomRight: '╯',
  horizontal: '─',
  vertical: '│',
} as const

/** 普通直角 box 字符集。 */
export const SQUARE_BOX = {
  topLeft: '┌',
  topRight: '┐',
  bottomLeft: '└',
  bottomRight: '┘',
  horizontal: '─',
  vertical: '│',
} as const

export type BoxChars = typeof ROUND_BOX

export const LAYOUT = {
  /** 消息间垂直留白行数。 */
  messageGap: 0,
  /** 内容左右内边距（空格数）。 */
  paddingX: 1,
  /** 状态栏高度。 */
  statusBarHeight: 1,
  /** 最小终端宽度/高度，低于则降级渲染。 */
  minWidth: 60,
  minHeight: 20,
} as const
