// ============================================================
// SessionListDialog.tsx
// Controlled recent-session picker view for the React/Ink TUI.
// ============================================================

import { Text } from 'ink'
import { getTheme } from '../../theme'
import { Card, PickerListItem } from '../Surface'

export interface SessionOption {
  id: string
  title: string
  updatedAt: string
  current: boolean
}

export function SessionListDialog({
  sessions,
  selectedIndex = 0,
  query = '',
}: {
  sessions: SessionOption[]
  selectedIndex?: number
  query?: string
}) {
  const t = getTheme()
  const maxVisible = 18
  const start = Math.min(
    Math.max(0, selectedIndex - Math.floor(maxVisible / 2)),
    Math.max(0, sessions.length - maxVisible),
  )
  const list = sessions.slice(start, start + maxVisible)
  const showing = sessions.length > maxVisible
    ? `Showing ${start + 1}-${start + list.length} of ${sessions.length}`
    : ''
  const footer = ['↑/↓ navigate', 'Enter resume', 'Esc cancel', showing].filter(Boolean).join(' · ')
  const subtitle = query ? `q: ${query}` : ''

  return (
    <Card title="Recent Sessions" subtitle={subtitle} tone="brand" footer={footer}>
      {list.length === 0 ? (
        <Text color={t.dim.hex()}>No saved sessions.</Text>
      ) : (
        list.map((session, i) => {
          const absoluteIndex = start + i
          const isSel = absoluteIndex === selectedIndex
          return (
            <PickerListItem
              key={session.id}
              selected={isSel}
              current={session.current}
              label={session.id.slice(0, 8) + '  ' + session.title.slice(0, 36)}
              meta={[{ text: session.updatedAt, tone: 'muted' }]}
            />
          )
        })
      )}
    </Card>
  )
}
