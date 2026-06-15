// ============================================================
// SessionListDialog.tsx — 会话列表选择对话框（对标 cc-haha dialog-session-list）
//
// 列出最近会话，可上下选择 resume。
// ============================================================

import { Box, Text } from 'ink'
import { useState } from 'react'
import { getTheme } from '../../theme'

export interface SessionOption {
  id: string
  title: string
  updatedAt: string
  current: boolean
}

export function SessionListDialog({
  sessions,
  onSelect,
  onResolve,
}: {
  sessions: SessionOption[]
  onSelect: (id: string) => void
  onResolve: (result: string | null) => void
}) {
  const t = getTheme()
  const [selected, setSelected] = useState(0)
  const list = sessions.slice(0, 15)

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Recent Sessions</Text>
      {list.length === 0 ? (
        <Text color={t.dim.hex()}>No saved sessions.</Text>
      ) : (
        list.map((s, i) => {
          const isSel = i === selected
          return (
            <Text key={s.id}>
              <Text color={isSel ? t.brand.hex() : t.dim.hex()} bold={isSel}>{isSel ? '❯ ' : '  '}</Text>
              {s.current ? <Text color={t.success.hex()}>●</Text> : <Text color={t.muted.hex()}>○</Text>}
              <Text color={t.text.hex()}> {s.id.slice(0, 8)}</Text>
              <Text color={t.dim.hex()}> {s.title.slice(0, 32)}</Text>
              <Text color={t.muted.hex()}> {s.updatedAt}</Text>
            </Text>
          )
        })
      )}
      <Text color={t.muted.hex()} dim marginTop={1}>↑↓ navigate · Enter resume · Esc cancel</Text>
    </Box>
  )
}
