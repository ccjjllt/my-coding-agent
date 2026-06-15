// ============================================================
// ModelDialog.tsx
// Controlled model/provider picker view for the React/Ink TUI.
// ============================================================

import { Box, Text } from 'ink'
import { getTheme } from '../../theme'

export interface ModelOption {
  label: string
  value: string
  providerKey?: string
  providerName?: string
  model?: string
  protocol?: string
  ready: boolean
  current: boolean
}

export function ModelDialog({
  options,
  selectedIndex = 0,
}: {
  options: ModelOption[]
  selectedIndex?: number
}) {
  const t = getTheme()
  const maxVisible = 18
  const start = Math.min(
    Math.max(0, selectedIndex - Math.floor(maxVisible / 2)),
    Math.max(0, options.length - maxVisible),
  )
  const list = options.slice(start, start + maxVisible)

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Select Model</Text>
      {list.length === 0 ? (
        <Text color={t.dim.hex()}>No models are available from the current provider registry.</Text>
      ) : (
        list.map((opt, i) => {
          const absoluteIndex = start + i
          const isSel = absoluteIndex === selectedIndex
          const current = opt.current ? '*' : ' '
          const ready = opt.ready ? 'ready' : 'no key'
          return (
            <Text key={opt.value}>
              <Text color={isSel ? t.brand.hex() : t.dim.hex()} bold={isSel}>{isSel ? '>' : ' '} </Text>
              <Text color={opt.current ? t.success.hex() : t.muted.hex()}>{current}</Text>
              <Text color={opt.ready ? t.text.hex() : t.muted.hex()}> {opt.label}</Text>
              <Text color={opt.ready ? t.success.hex() : t.warning.hex()}> [{ready}]</Text>
              {opt.protocol ? <Text color={t.dim.hex()}> {opt.protocol}</Text> : null}
            </Text>
          )
        })
      )}
      {options.length > maxVisible ? (
        <Text color={t.dim.hex()}>Showing {start + 1}-{start + list.length} of {options.length}</Text>
      ) : null}
      <Text color={t.muted.hex()} dim marginTop={1}>Up/Down navigate | Enter select | Esc cancel</Text>
    </Box>
  )
}
