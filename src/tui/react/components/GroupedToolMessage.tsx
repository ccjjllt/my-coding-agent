// ============================================================
// GroupedToolMessage.tsx — 同批工具调用折叠（对标 cc-haha GroupedToolUseContent）
// 把连续的工具结果折叠成一条摘要 + 前 N 条预览，避免刷屏。
// ============================================================

import { Box, Text } from 'ink'
import type { UIMessage } from '../types'
import { getTheme } from '../theme'

function summarizeNames(messages: UIMessage[]): string {
  // 试从消息 content 第一行解出工具名，否则统一记为 tool。
  const names: string[] = []
  for (const m of messages) {
    const firstLine = String(m.content || '').split('\n', 1)[0] || ''
    const match = firstLine.match(/^([A-Za-z][A-Za-z0-9_]*)/)
    names.push(match ? match[1] : 'tool')
  }
  return [...new Set(names)].slice(0, 6).join(', ')
}

export function GroupedToolMessage({ messages, maxPreview = 4 }: { messages: UIMessage[]; maxPreview?: number }) {
  const t = getTheme()
  if (!messages.length) return null
  const names = summarizeNames(messages)
  const preview = messages.slice(0, maxPreview)
  const overflow = Math.max(0, messages.length - preview.length)

  return (
    <Box flexDirection="column" marginY={0}>
      <Box>
        <Text color={t.info.hex()} bold>● Tools</Text>
        <Text color={t.dim.hex()}> {messages.length} call(s){names ? ': ' + names : ''}</Text>
      </Box>
      {preview.map((m) => {
        const firstLine = String(m.content || '').split('\n', 1)[0] || ''
        const dim = firstLine.length > 80 ? firstLine.slice(0, 78) + '…' : firstLine
        return (
          <Text key={m.id} color={t.dim.hex()}>{'  · '}{dim}</Text>
        )
      })}
      {overflow > 0 ? (
        <Text color={t.muted.hex()} dim>{'  '}…+{overflow} more (PgUp to expand)</Text>
      ) : null}
    </Box>
  )
}
