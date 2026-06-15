// ============================================================
// Header.tsx — 顶部品牌区（iOS 简约风：留白 + 低饱和品牌色）
// D7 修复：不再把所有状态信息挤进单行被截断。
// ============================================================

import { Box, Text } from 'ink'
import type { RuntimeInfo } from '../types'
import { getTheme } from '../theme'

export function Header({ version, runtime }: { version: string; runtime: RuntimeInfo }) {
  const t = getTheme()
  return (
    <Box flexDirection="column">
      <Box gap={1}>
        <Text color={t.brand.hex()} bold>Chovy Code</Text>
        <Text color={t.muted.hex()}>v{version}</Text>
      </Box>
      <Text color={t.borderDim.hex()}>{'─'.repeat(0)}</Text>
    </Box>
  )
}
