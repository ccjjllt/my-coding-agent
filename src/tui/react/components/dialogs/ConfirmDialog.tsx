// ============================================================
// ConfirmDialog.tsx — 通用确认对话框（Yes/No）
// 用于危险操作前的二次确认。
// ============================================================

import { Box, Text } from 'ink'
import { useState } from 'react'
import { getTheme } from '../../theme'
import { Card } from '../Surface'

export function ConfirmDialog({
  title,
  message,
  detail,
  onResolve,
}: {
  title: string
  message: string
  detail?: string
  onResolve: (result: boolean) => void
}) {
  const t = getTheme()
  // 0 = yes, 1 = no
  const [selected, setSelected] = useState(0)
  const [showDetail, setShowDetail] = useState(false)
  void onResolve
  const footer = '↑/↓ select · Enter confirm · Esc cancel' + (detail ? ' · D details' : '')

  return (
    <Card title={title} tone="warning" footer={footer}>
      <Text color={t.text.hex()}>{message}</Text>
      <Box marginTop={1}>
        <Text color={selected === 0 ? t.success.hex() : t.dim.hex()} bold={selected === 0}>
          {selected === 0 ? '> ' : '  '}Yes
        </Text>
        <Text>    </Text>
        <Text color={selected === 1 ? t.danger.hex() : t.dim.hex()} bold={selected === 1}>
          {selected === 1 ? '> ' : '  '}No
        </Text>
      </Box>
      {detail && showDetail ? (
        <Box marginTop={1} flexDirection="column">
          {detail.split('\n').map((line, i) => (
            <Text key={i} color={t.dim.hex()}>{line}</Text>
          ))}
        </Box>
      ) : null}
    </Card>
  )
}
