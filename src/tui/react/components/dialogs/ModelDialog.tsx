// ============================================================
// ModelDialog.tsx
// Controlled model/provider picker view for the React/Ink TUI.
// ============================================================

import { Text } from 'ink'
import { getTheme } from '../../theme'
import { Card, PickerListItem } from '../Surface'

export interface ModelOption {
  label: string
  value: string
  providerKey?: string
  providerName?: string
  model?: string
  protocol?: string
  ready: boolean
  current: boolean
}

export function ModelDialog({
  options,
  selectedIndex = 0,
  query = '',
}: {
  options: ModelOption[]
  selectedIndex?: number
  query?: string
}) {
  const t = getTheme()
  const maxVisible = 18
  const start = Math.min(
    Math.max(0, selectedIndex - Math.floor(maxVisible / 2)),
    Math.max(0, options.length - maxVisible),
  )
  const list = options.slice(start, start + maxVisible)
  const showing = options.length > maxVisible
    ? `Showing ${start + 1}-${start + list.length} of ${options.length}`
    : ''
  const footer = ['↑/↓ navigate', 'Enter select', 'Esc cancel', showing].filter(Boolean).join(' · ')
  const subtitle = query ? `q: ${query}` : ''

  return (
    <Card title="Select Model" subtitle={subtitle} tone="brand" footer={footer}>
      {list.length === 0 ? (
        <Text color={t.dim.hex()}>No models are available from the current provider registry.</Text>
      ) : (
        list.map((opt, i) => {
          const absoluteIndex = start + i
          const isSel = absoluteIndex === selectedIndex
          const meta = []
          meta.push({ text: opt.ready ? '[ready]' : '[no key]', tone: (opt.ready ? 'success' : 'warning') as 'success' | 'warning' })
          if (opt.protocol) meta.push({ text: opt.protocol, tone: 'muted' as const })
          return (
            <PickerListItem
              key={opt.value}
              selected={isSel}
              current={opt.current}
              ready={opt.ready}
              label={opt.label}
              meta={meta}
            />
          )
        })
      )}
    </Card>
  )
}
