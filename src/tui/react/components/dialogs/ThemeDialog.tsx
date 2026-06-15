// ============================================================
// ThemeDialog.tsx
// Controlled theme picker view for the React/Ink TUI.
// ============================================================

import { Box, Text } from 'ink'
import { getTheme, listThemeNames } from '../../theme'

export function ThemeDialog({
  currentTheme,
  selectedIndex = 0,
}: {
  currentTheme: string
  selectedIndex?: number
}) {
  const names = listThemeNames()
  const t = getTheme()

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Select Theme</Text>
      {names.map((name, i) => {
        const isSel = i === selectedIndex
        const isCurrent = name === currentTheme
        return (
          <Text key={name}>
            <Text color={isSel ? t.brand.hex() : t.dim.hex()} bold={isSel}>{isSel ? '>' : ' '} </Text>
            <Text color={isCurrent ? t.success.hex() : t.muted.hex()}>{isCurrent ? '*' : ' '}</Text>
            <Text color={t.text.hex()}> {name}</Text>
          </Text>
        )
      })}
      <Text color={t.muted.hex()} dim marginTop={1}>Up/Down navigate | Enter select | Esc cancel</Text>
    </Box>
  )
}
