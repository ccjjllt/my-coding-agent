// ============================================================
// Toasts.tsx — 通知条（D4：接通未订阅的引擎事件后显示）
// ============================================================

import { Box, Text } from 'ink'
import type { Toast } from '../types'
import { getTheme } from '../theme'

export function Toasts({ toasts }: { toasts: Toast[] }) {
  const t = getTheme()
  if (!toasts.length) return null
  return (
    <Box flexDirection="column">
      {toasts.map((toast) => {
        const color = toast.kind === 'success' ? t.success.hex()
          : toast.kind === 'warning' ? t.warning.hex()
          : toast.kind === 'danger' ? t.danger.hex()
          : t.info.hex()
        const icon = toast.kind === 'success' ? '✓'
          : toast.kind === 'warning' ? '⚠'
          : toast.kind === 'danger' ? '✗'
          : 'ℹ'
        return (
          <Text key={toast.id}>
            <Text color={color}>{icon}</Text>
            <Text color={t.dim.hex()}> {toast.message}</Text>
          </Text>
        )
      })}
    </Box>
  )
}
