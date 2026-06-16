// ============================================================
// Surface.tsx
// 共享视觉容器：Card / Banner / Divider / PickerListItem
//
// 目标：所有 dialog / picker 走同一套圆角 + brand 边框 + paddingX/Y，
// 风格保持 iOS 简约风（参见 theme.ts 中的 systemColors）。
// ============================================================

import { Box, Text } from 'ink'
import { getTheme, type Theme } from '../theme'

export type SurfaceTone = 'brand' | 'info' | 'success' | 'warning' | 'danger' | 'muted'

function toneColor(t: Theme, tone: SurfaceTone): string {
  switch (tone) {
    case 'info': return t.info.hex()
    case 'success': return t.success.hex()
    case 'warning': return t.warning.hex()
    case 'danger': return t.danger.hex()
    case 'muted': return t.muted.hex()
    case 'brand':
    default: return t.brand.hex()
  }
}

export interface CardProps {
  /** Title rendered with the same tone as the border. */
  title?: string
  /** Optional subtitle/eyebrow rendered just below the title in muted tone. */
  subtitle?: string
  /** Visual tone of the border + title. Defaults to brand. */
  tone?: SurfaceTone
  /** Card body. */
  children?: any
  /** Override left/right padding inside the card. */
  paddingX?: number
  /** Override top/bottom padding inside the card. */
  paddingY?: number
  /** Hint text rendered as a footer (typically a key legend). */
  footer?: string
  /** Optional fixed width. */
  width?: number
}

/** 圆角 + brand 边框 + 标题/副标题/正文/页脚的统一卡片容器。*/
export function Card({ title, subtitle, tone = 'brand', children, paddingX = 2, paddingY = 1, footer, width }: CardProps) {
  const t = getTheme()
  const color = toneColor(t, tone)
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={paddingX} paddingY={paddingY} width={width}>
      {title ? <Text color={color} bold>{title}</Text> : null}
      {subtitle ? <Text color={t.muted.hex()}>{subtitle}</Text> : null}
      {children}
      {footer ? <Text color={t.muted.hex()} dim>{footer}</Text> : null}
    </Box>
  )
}

export interface BannerProps {
  tone?: SurfaceTone
  children?: any
}

/** 单行强调横幅（iOS 风：带圆角左侧色条 + 文字）。*/
export function Banner({ tone = 'info', children }: BannerProps) {
  const t = getTheme()
  return (
    <Box>
      <Text color={toneColor(t, tone)} bold>{'• '}</Text>
      <Text color={t.text.hex()}>{children}</Text>
    </Box>
  )
}

/** 单行 dim 分隔线，留白替代实线。*/
export function Divider({ width = 80 }: { width?: number }) {
  const t = getTheme()
  const len = Math.max(8, Math.min(120, Math.floor(width)))
  return <Text color={t.borderDim.hex()} dim>{'─'.repeat(len)}</Text>
}

export interface PickerListItemProps {
  selected?: boolean
  current?: boolean
  ready?: boolean
  /** Primary label (e.g. model name). */
  label: string
  /** Optional trailing meta (right-aligned tokens). */
  meta?: Array<{ text: string; tone?: SurfaceTone }>
}

/** 列表项的统一布局：[> ] [*] label … meta meta meta */
export function PickerListItem({ selected, current, ready = true, label, meta = [] }: PickerListItemProps) {
  const t = getTheme()
  const cursor = selected ? '>' : ' '
  const flag = current ? '*' : ' '
  return (
    <Text>
      <Text color={selected ? t.brand.hex() : t.dim.hex()} bold={selected}>{cursor + ' '}</Text>
      <Text color={current ? t.success.hex() : t.muted.hex()}>{flag}</Text>
      <Text color={ready ? t.text.hex() : t.muted.hex()}> {label}</Text>
      {meta.map((m, i) => (
        <Text key={i} color={toneColor(t, m.tone || 'muted')}> {m.text}</Text>
      ))}
    </Text>
  )
}
