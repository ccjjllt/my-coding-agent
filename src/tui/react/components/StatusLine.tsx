// ============================================================
// StatusLine.tsx — 底部状态栏（对标 cc-haha StatusLine + StatusNotices）
//
// 左：model · provider · mode · permission
// 右：ctx 进度条 · cost · session
// D7 修复：不再把所有信息挤一行截断，左右分区，超长省略中间。
// ============================================================

import { Box, Text } from 'ink'
import type { Metrics, RuntimeInfo } from '../types'
import { getTheme } from '../theme'

export function StatusLine({ metrics, runtime }: { metrics: Metrics; runtime: RuntimeInfo }) {
  const t = getTheme()
  const ctx = metrics.contextPercent || 0
  const cost = Number(metrics.costUSD || 0)
  // 小额成本显示 4 位小数避免抖动
  const costStr = cost > 0 && cost < 0.1 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`
  const session = runtime.sessionId ? runtime.sessionId.slice(0, 8) : 'new'

  // ctx 进度条：10 格
  const barLen = 10
  const filled = Math.min(barLen, Math.round(ctx / 100 * barLen))
  const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled)
  const ctxColor = ctx >= 90 ? t.danger.hex() : ctx >= 70 ? t.warning.hex() : t.success.hex()

  return (
    <Box>
      <Text color={t.border.hex()}>{' '}</Text>
      <Text>
        <Text color={t.brand.hex()} bold>{runtime.model}</Text>
        <Text color={t.dim.hex()}> · {runtime.providerName}</Text>
        <Text color={t.dim.hex()}> · {runtime.mode}/{runtime.permissionMode}</Text>
      </Text>
      <Text>    </Text>
      <Text>
        <Text color={t.dim.hex()}>ctx </Text>
        <Text color={ctxColor}>{bar}</Text>
        <Text color={t.dim.hex()}> {ctx}%</Text>
      </Text>
      <Text color={t.dim.hex()}> · {metrics.tokens} tok · {costStr} · s:{session}</Text>
    </Box>
  )
}
