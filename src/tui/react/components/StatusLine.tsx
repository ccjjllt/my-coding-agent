// ============================================================
// StatusLine.tsx
// Compact runtime status footer: model/provider/mode plus context, tokens,
// cost, and session.
// ============================================================

import { Box, Text } from 'ink'
import type { Metrics, RuntimeInfo } from '../types'
import { getTheme } from '../theme'

export function StatusLine({ metrics, runtime }: { metrics: Metrics; runtime: RuntimeInfo }) {
  const t = getTheme()
  const ctx = Math.max(0, Math.min(100, metrics.contextPercent || 0))
  const cost = Number(metrics.costUSD || 0)
  const costStr = cost > 0 && cost < 0.1 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`
  const session = runtime.sessionId ? runtime.sessionId.slice(0, 8) : 'new'
  const barLen = 10
  const filled = Math.min(barLen, Math.round(ctx / 100 * barLen))
  const bar = `[${'#'.repeat(filled)}${'-'.repeat(barLen - filled)}]`
  const ctxColor = ctx >= 90 ? t.danger.hex() : ctx >= 70 ? t.warning.hex() : t.success.hex()

  return (
    <Box>
      <Text color={t.brand.hex()} bold>{runtime.model}</Text>
      <Text color={t.dim.hex()}> | {runtime.providerName}</Text>
      <Text color={t.dim.hex()}> | {runtime.mode}/{runtime.permissionMode}</Text>
      <Text>    </Text>
      <Text color={t.dim.hex()}>ctx </Text>
      <Text color={ctxColor}>{bar}</Text>
      <Text color={t.dim.hex()}> {ctx}% | {metrics.tokens} tok | {costStr} | s:{session}</Text>
    </Box>
  )
}
