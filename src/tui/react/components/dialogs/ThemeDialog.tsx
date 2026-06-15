// ============================================================
// ThemeDialog.tsx — 主题选择对话框
// ============================================================

import { Box, Text } from 'ink'
import { useState } from 'react'
import { getTheme, listThemeNames, applyTheme } from '../../theme'

export function ThemeDialog({
  currentTheme,
  onSelect,
  onResolve,
}: {
  currentTheme: string
  onSelect: (name: string) => void
  onResolve: (result: string | null) => void
}) {
  const names = listThemeNames()
  const [selected, setSelected] = useState(Math.max(0, names.indexOf(currentTheme)))
  const t = getTheme()

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Select Theme</Text>
      {names.map((name, i) => {
        const isSel = i === selected
        const isCurrent = name === currentTheme
        return (
          <Text key={name}>
            <Text color={isSel ? t.brand.hex() : t.dim.hex()} bold={isSel}>{isSel ? '❯' : ' '} </Text>
            {isCurrent ? <Text color={t.success.hex()}>●</Text> : <Text color={t.muted.hex()}>○</Text>}
            <Text color={t.text.hex()}> {name}</Text>
          </Text>
        )
      })}
      <Text color={t.muted.hex()} dim marginTop={1}>↑↓ navigate · Enter select · Esc cancel</Text>
    </Box>
  )
}
