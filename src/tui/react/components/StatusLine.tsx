// ============================================================
// StatusLine.tsx
// Compact runtime status footer: model/provider/mode plus context, tokens,
// cost, and session.
// ============================================================

import { Box, Text } from 'ink'
import type { Metrics, RuntimeInfo } from '../types'
import { getTheme } from '../theme'
import { buildStatusLineView } from '../statusLine'

export function StatusLine({ metrics, runtime, width = 100 }: {
  metrics: Metrics
  runtime: RuntimeInfo
  width?: number
}) {
  const t = getTheme()
  const view = buildStatusLineView({ metrics, runtime, width })
  const ctx = view.contextPercent
  const ctxColor = ctx >= 90 ? t.danger.hex() : ctx >= 70 ? t.warning.hex() : t.success.hex()

  return (
    <Box width={width}>
      <Text color={t.brand.hex()} bold>{view.model}</Text>
      {view.provider ? <Text color={t.dim.hex()}> | {view.provider}</Text> : null}
      {view.mode ? <Text color={t.dim.hex()}> | {view.mode}</Text> : null}
      {view.spacer ? <Text>{view.spacer}</Text> : null}
      {view.contextPrefix ? <Text color={t.dim.hex()}>{view.contextPrefix}</Text> : null}
      {view.contextBar ? <Text color={ctxColor}>{view.contextBar}</Text> : null}
      {view.tail ? <Text color={t.dim.hex()}>{view.tail}</Text> : null}
    </Box>
  )
}
