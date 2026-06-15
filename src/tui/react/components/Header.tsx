// ============================================================
// Header.tsx
// Compact iOS-style brand header for the React/Ink TUI.
// ============================================================

import { Box, Text } from 'ink'
import type { RuntimeInfo } from '../types'
import { getTheme } from '../theme'

export function Header({ version, runtime, width }: { version: string; runtime: RuntimeInfo; width: number }) {
  const t = getTheme()
  const rule = '-'.repeat(Math.max(24, Math.min(width, 120)))
  const provider = runtime.providerName || 'provider'

  return (
    <Box flexDirection="column">
      <Box gap={1}>
        <Text color={t.brand.hex()} bold>Chovy Code</Text>
        <Text color={t.muted.hex()}>v{version}</Text>
        <Text color={t.dim.hex()}>{runtime.mode}/{runtime.permissionMode}</Text>
        <Text color={t.dim.hex()}>{provider}</Text>
      </Box>
      <Text color={t.borderDim.hex()}>{rule}</Text>
    </Box>
  )
}
