// ============================================================
// GroupedToolMessage.tsx — 同批工具调用折叠（对标 cc-haha GroupedToolUseContent）
//
// 把连续的工具结果折叠成一条摘要，避免刷屏。
// ============================================================

import { Box, Text } from 'ink'
import type { ToolEvent } from '../types'
import { getTheme } from '../theme'

export function GroupedToolMessage({ events }: { events: ToolEvent[] }) {
  const t = getTheme()
  if (!events.length) return null

  const done = events.filter((e) => e.status === 'done').length
  const failed = events.filter((e) => e.status === 'failed').length
  const running = events.filter((e) => e.status === 'running').length
  const names = [...new Set(events.map((e) => e.name))]

  return (
    <Box flexDirection="column" marginY={0}>
      <Box>
        <Text color={t.info.hex()} bold>⚙ Tools</Text>
        <Text color={t.dim.hex()}> {events.length} call(s): {names.join(', ')}</Text>
      </Box>
      <Box>
        {done > 0 ? <Text color={t.success.hex()}>✓ {done} done</Text> : null}
        {failed > 0 ? <Text color={t.danger.hex()}>✗ {failed} failed</Text> : null}
        {running > 0 ? <Text color={t.warning.hex()}>⏳ {running} running</Text> : null}
      </Box>
      {events.slice(0, 5).map((e) => (
        <Text key={e.id} color={t.dim.hex()}>
          {'  '}{e.status === 'done' ? '✓' : e.status === 'failed' ? '✗' : '⏳'} {e.name}
          {e.durationMs ? ` (${e.durationMs}ms)` : ''}
        </Text>
      ))}
      {events.length > 5 ? (
        <Text color={t.muted.hex()} dim>{'  '}… +{events.length - 5} more</Text>
      ) : null}
    </Box>
  )
}
