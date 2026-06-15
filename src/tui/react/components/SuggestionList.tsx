// ============================================================
// SuggestionList.tsx
// Compact slash-command and @file autocomplete display.
// ============================================================

import { Box, Text } from 'ink'
import { getTheme } from '../theme'
import type { Suggestion } from '../types'

export function SuggestionList({ suggestion }: { suggestion: Suggestion }) {
  const t = getTheme()
  if (!suggestion.visible || suggestion.items.length === 0) return null

  const title = suggestion.type === 'file' ? 'Files' : 'Commands'

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={t.muted.hex()}>{title}</Text>
      {suggestion.items.map((item, index) => {
        const selected = index === suggestion.selectedIndex
        const label = suggestion.type === 'file'
          ? item.displayPath || item.relativePath || item.name
          : `/${item.name}`
        const detail = suggestion.type === 'command' && item.description ? `  ${item.description}` : ''
        return (
          <Text key={`${suggestion.type}-${label}-${index}`}>
            <Text color={selected ? t.brand.hex() : t.dim.hex()} bold={selected}>{selected ? '>' : ' '} </Text>
            <Text color={selected ? t.text.hex() : t.muted.hex()}>{label}</Text>
            {detail ? <Text color={t.dim.hex()}>{detail}</Text> : null}
          </Text>
        )
      })}
      <Text color={t.muted.hex()} dim>Up/Down navigate | Tab accept | Esc close</Text>
    </Box>
  )
}

