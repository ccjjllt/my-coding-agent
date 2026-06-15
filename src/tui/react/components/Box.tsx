// ============================================================
// Box.tsx — 圆角/方角边框容器（对标 ClaudeCode 的 ╭─╮ 观感）
// ============================================================

import { Box as InkBox, Text } from 'ink'
import type { ReactNode } from 'react'
import { getTheme, ROUND_BOX, SQUARE_BOX, type BoxChars } from '../theme'

export function RoundedBox({
  title,
  children,
  padding = 1,
  show = true,
}: {
  title?: string
  children?: ReactNode
  padding?: number
  show?: boolean
}) {
  const t = getTheme()
  if (!show) return null
  return (
    <InkBox
      flexDirection="column"
      borderStyle="round"
      borderColor={t.border.hex ? undefined : undefined}
      padding={padding}
    >
      {title ? <Text color={t.brand.hex()} bold>{title}</Text> : null}
      {children}
    </InkBox>
  )
}

export { ROUND_BOX, SQUARE_BOX }
export type { BoxChars }
