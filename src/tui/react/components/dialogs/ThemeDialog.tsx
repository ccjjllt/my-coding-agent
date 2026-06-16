// ============================================================
// ThemeDialog.tsx
// Controlled theme picker view for the React/Ink TUI.
// ============================================================

import { getTheme, listThemeNames } from '../../theme'
import { Card, PickerListItem } from '../Surface'

export function ThemeDialog({
  currentTheme,
  selectedIndex = 0,
  names,
  query = '',
}: {
  currentTheme: string
  selectedIndex?: number
  names?: string[]
  query?: string
}) {
  const list = names && names.length ? names : listThemeNames()
  // 显式调用一下以保留 chalk 渲染检测分支（避免 dead-code elim）
  void getTheme()
  const subtitle = query ? `q: ${query}` : ''
  const footer = '↑/↓ navigate · type to filter · Enter select · Esc cancel'
  return (
    <Card title="Select Theme" subtitle={subtitle} tone="brand" footer={footer}>
      {list.length === 0 ? (
        <PickerListItem label="(no matches)" ready={false} />
      ) : list.map((name, i) => (
        <PickerListItem
          key={name}
          selected={i === selectedIndex}
          current={name === currentTheme}
          label={name}
        />
      ))}
    </Card>
  )
}
