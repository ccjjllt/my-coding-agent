// ============================================================
// Header.tsx
// Compact iOS-style brand header for the React/Ink TUI.
// ============================================================

import { Box, Text } from 'ink'
import type { RuntimeInfo } from '../types'
import { getTheme } from '../theme'
import { buildHeaderView } from '../frameChrome'

export function Header({ version, runtime, width }: { version: string; runtime: RuntimeInfo; width: number }) {
  const t = getTheme()
  const view = buildHeaderView({ version, runtime, width })

  return (
    <Box flexDirection="column">
      <Box gap={1}>
        <Text color={t.brand.hex()} bold>{view.brand}</Text>
        {view.version ? <Text color={t.muted.hex()}>{view.version}</Text> : null}
        {view.mode ? <Text color={t.dim.hex()}>{view.mode}</Text> : null}
        {view.provider ? <Text color={t.dim.hex()}>{view.provider}</Text> : null}
      </Box>
      <Text color={t.borderDim.hex()}>{view.rule}</Text>
    </Box>
  )
}
