// ============================================================
// SessionListDialog.tsx
// Controlled recent-session picker view for the React/Ink TUI.
// ============================================================

import { Box, Text } from 'ink'
import { getTheme } from '../../theme'

export interface SessionOption {
  id: string
  title: string
  updatedAt: string
  current: boolean
}

export function SessionListDialog({
  sessions,
  selectedIndex = 0,
}: {
  sessions: SessionOption[]
  selectedIndex?: number
}) {
  const t = getTheme()
  const maxVisible = 18
  const start = Math.min(
    Math.max(0, selectedIndex - Math.floor(maxVisible / 2)),
    Math.max(0, sessions.length - maxVisible),
  )
  const list = sessions.slice(start, start + maxVisible)

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Recent Sessions</Text>
      {list.length === 0 ? (
        <Text color={t.dim.hex()}>No saved sessions.</Text>
      ) : (
        list.map((session, i) => {
          const absoluteIndex = start + i
          const isSel = absoluteIndex === selectedIndex
          const current = session.current ? '*' : ' '
          return (
            <Text key={session.id}>
              <Text color={isSel ? t.brand.hex() : t.dim.hex()} bold={isSel}>{isSel ? '>' : ' '} </Text>
              <Text color={session.current ? t.success.hex() : t.muted.hex()}>{current}</Text>
              <Text color={t.text.hex()}> {session.id.slice(0, 8)}</Text>
              <Text color={t.dim.hex()}> {session.title.slice(0, 36)}</Text>
              <Text color={t.muted.hex()}> {session.updatedAt}</Text>
            </Text>
          )
        })
      )}
      {sessions.length > maxVisible ? (
        <Text color={t.dim.hex()}>Showing {start + 1}-{start + list.length} of {sessions.length}</Text>
      ) : null}
      <Text color={t.muted.hex()} dim marginTop={1}>Up/Down navigate | Enter resume | Esc cancel</Text>
    </Box>
  )
}
