// ============================================================
// ModelDialog.tsx — 模型/Provider 选择对话框（对标 cc-haha dialog-model）
//
// 列出所有配置好的 provider 与模型，可上下选择切换。
// 取代旧的 /model <name> 文本输入。
// ============================================================

import { Box, Text } from 'ink'
import { useState } from 'react'
import { getTheme } from '../../theme'

export interface ModelOption {
  label: string      // 显示名（如 "MiniMax / MiniMax-M2.7"）
  value: string      // 选择值（传给 runtime.setModel）
  ready: boolean     // 是否已配置 key
  current: boolean   // 是否当前模型
}

export function ModelDialog({
  options,
  onSelect,
  onResolve,
}: {
  options: ModelOption[]
  onSelect: (value: string) => void
  onResolve: (result: string | null) => void
}) {
  const t = getTheme()
  const [selected, setSelected] = useState(options.findIndex((o) => o.current) >= 0 ? options.findIndex((o) => o.current) : 0)

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Select Model</Text>
      {options.map((opt, i) => {
        const isSel = i === selected
        const marker = isSel ? '❯' : ' '
        return (
          <Text key={opt.value}>
            <Text color={isSel ? t.brand.hex() : t.dim.hex()} bold={isSel}>{marker} </Text>
            {opt.current ? <Text color={t.success.hex()}>●</Text> : <Text color={t.muted.hex()}>○</Text>}
            <Text color={opt.ready ? t.text.hex() : t.muted.hex()}> {opt.label}</Text>
            {!opt.ready ? <Text color={t.warning.hex()}> (no key)</Text> : null}
          </Text>
        )
      })}
      <Text color={t.muted.hex()} dim marginTop={1}>↑↓ navigate · Enter select · Esc cancel</Text>
    </Box>
  )
}
