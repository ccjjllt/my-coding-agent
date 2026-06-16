// ============================================================
// StatusLine.tsx
// Compact runtime status footer: model/provider/mode plus context, tokens,
// cost, and session.
// ============================================================

import { Box, Text } from 'ink'
import type { Metrics, RuntimeInfo } from '../types'
import { getTheme, type Theme } from '../theme'
import { buildStatusLineView, type StatusCell, type StatusCellTone } from '../statusLine'

function toneColor(t: Theme, tone: StatusCellTone): string {
  switch (tone) {
    case 'brand': return t.brand.hex()
    case 'text': return t.text.hex()
    case 'dim': return t.dim.hex()
    case 'muted': return t.muted.hex()
    case 'info': return t.info.hex()
    case 'success': return t.success.hex()
    case 'warning': return t.warning.hex()
    case 'danger': return t.danger.hex()
    default: return t.text.hex()
  }
}

export function StatusLine({ metrics, runtime, width = 100 }: {
  metrics: Metrics
  runtime: RuntimeInfo
  width?: number
}) {
  const t = getTheme()
  const view = buildStatusLineView({ metrics, runtime, width })
  const cells: StatusCell[] = view.cells || []

  return (
    <Box width={width}>
      {cells.map((cell, i) => (
        <Text key={cell.id}>
          {i > 0 ? <Text color={t.muted.hex()}> | </Text> : null}
          <Text color={toneColor(t, cell.tone)} bold={cell.bold}>{cell.text}</Text>
        </Text>
      ))}
    </Box>
  )
}
