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
  // O12: secondary info line (cwd basename + provider key) on wider terminals.
  const showSecondary = (width || 0) >= 90
  const cwd = String(runtime?.cwd || '')
  const cwdShort = cwd ? cwd.replace(/\\/g, '/').split('/').slice(-2).join('/') : ''
  const providerKey = runtime?.providerKey ? `[${runtime.providerKey}]` : ''
  const session = runtime?.sessionId && runtime.sessionId !== 'new'
    ? `s:${String(runtime.sessionId).slice(0, 8)}`
    : ''

  return (
    <Box flexDirection="column">
      <Box gap={1}>
        <Text color={t.brand.hex()} bold>{view.brand}</Text>
        {view.version ? <Text color={t.muted.hex()}>{view.version}</Text> : null}
        {view.mode ? <Text color={t.dim.hex()}>{view.mode}</Text> : null}
        {view.provider ? <Text color={t.dim.hex()}>{view.provider}</Text> : null}
        {showSecondary && providerKey ? <Text color={t.muted.hex()}>{providerKey}</Text> : null}
      </Box>
      {showSecondary && (cwdShort || session) ? (
        <Box gap={1}>
          {cwdShort ? <Text color={t.muted.hex()}>{cwdShort}</Text> : null}
          {session ? <Text color={t.muted.hex()}>{session}</Text> : null}
        </Box>
      ) : null}
      <Text color={t.borderDim.hex()}>{view.rule}</Text>
    </Box>
  )
}
