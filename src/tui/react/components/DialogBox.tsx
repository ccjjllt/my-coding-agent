// ============================================================
// DialogBox.tsx — 模态对话框（D6：纯状态驱动，无 setInterval 轮询）
//
// 用户上下选择，Enter 确认，Esc 取消，D 查看详情。
// ============================================================

import { Box, Text } from 'ink'
import { useState } from 'react'
import type { DialogRequest } from '../types'
import { getTheme } from '../theme'

export function DialogBox({
  request,
  onResolve,
}: {
  request: DialogRequest
  onResolve: (result: string | null) => void
}) {
  const t = getTheme()
  const [selected, setSelected] = useState(0)
  const [detailVisible, setDetailVisible] = useState(false)

  // 键盘处理在 App.useInput 中转发到这里；这里渲染当前选择。
  // App 通过 keydown 事件调用本组件暴露的导航方法。
  const body = detailVisible && request.detail ? request.detail : request.message

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      {request.title ? (
        <Text color={t.brand.hex()} bold>{request.title}</Text>
      ) : null}
      <Box flexDirection="column">
        {body.split('\n').map((line, i) => (
          <Text key={i} color={t.text.hex()}>{line}</Text>
        ))}
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {request.options.map((opt, i) => (
          <Text key={opt}>
            <Text color={i === selected ? t.brand.hex() : t.dim.hex()} bold={i === selected}>
              {i === selected ? '❯ ' : '  '}{opt}
            </Text>
          </Text>
        ))}
      </Box>
      <Text color={t.muted.hex()} dim marginTop={1}>
        ↑↓ navigate · Enter select · Esc cancel{request.detail ? ' · D details' : ''}
      </Text>
    </Box>
  )
}

/** 暴露给 App 的导航控制器。 */
export function createDialogNavigator(
  request: DialogRequest,
  onResolve: (result: string | null) => void,
) {
  let selected = 0
  let detailVisible = false
  return {
    handleKey: (key: { name?: string }): boolean => {
      if (key.name === 'up') { selected = Math.max(0, selected - 1); return true }
      if (key.name === 'down') { selected = Math.min(request.options.length - 1, selected + 1); return true }
      if (key.name === 'return') { onResolve(request.options[selected] ?? null); return true }
      if (key.name === 'escape') { onResolve(null); return true }
      if (key.name === 'd' && request.detail) { detailVisible = !detailVisible; return true }
      return false
    },
    get selected() { return selected },
    get detailVisible() { return detailVisible },
  }
}
