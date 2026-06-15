// ============================================================
// PromptInput.tsx — 多行输入框（Ink TextInput 扩展）
//
// 支持多行、斜杠命令、@文件引用、历史。
// 提交时分发：/ 开头 → command 事件；! 开头 → shell；否则 submit。
// ============================================================

import { Box, Text } from 'ink'
import { useCallback, useState } from 'react'
import { getTheme } from '../theme'
import { useInputState } from '../hooks/useInputState'

export function PromptInput({
  onSubmit,
  onCommand,
  mode,
  permissionMode,
}: {
  onSubmit: (text: string) => void
  onCommand: (payload: { command: string; args: string }) => void
  mode: string
  permissionMode: string
}) {
  const t = getTheme()
  const { text, setText, handleInput } = useInputState()
  const [hint, setHint] = useState('')

  const submit = useCallback((raw: string) => {
    const value = raw.trim()
    if (!value) return
    if (value.startsWith('/')) {
      const space = value.indexOf(' ')
      const command = space > 0 ? value.slice(1, space) : value.slice(1)
      const args = space > 0 ? value.slice(space + 1).trim() : ''
      onCommand({ command, args })
    } else {
      onSubmit(value)
    }
    setText('')
  }, [onSubmit, onCommand, setText])

  // Ink 全局 useInput 在 App 层处理按键；这里展示当前文本。
  // 通过 ref 暴露 submit/handleInput 给 App。
  // （实际按键绑定在 App.tsx 的 useInput 中调用 handleInput/submit）

  const placeholder = text ? '' : t.muted('Ask Chovy to build, inspect, edit, run, or /help')

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={t.borderDim.hex()}>{'─'.repeat(0)}</Text>
      <Box>
        <Text color={t.brand.hex()} bold>{'> '}</Text>
        <Text color={t.text.hex()}>{text}</Text>
        {placeholder ? <Text>{placeholder}</Text> : null}
      </Box>
      <Box>
        <Text color={t.muted.hex()} dim>
          Enter send · Ctrl+J newline · / commands · ! shell · @file · Ctrl+C exit{'  '}
        </Text>
        {/* Phase 4c：彩色模式徽章（build=绿、plan=蓝、compose=紫） */}
        <Text color={modeBadgeColor(mode).hex()} bold>[{mode}]</Text>
        <Text> </Text>
        <Text color={permBadgeColor(permissionMode, t).hex()} bold>[{permissionMode}]</Text>
      </Box>
    </Box>
  )
}

function modeBadgeColor(mode: string) {
  const t = getTheme()
  if (mode === 'plan') return t.info
  if (mode === 'compose') return t.warning
  return t.success
}

function permBadgeColor(perm: string, t: ReturnType<typeof getTheme>) {
  if (perm === 'bypassPermissions') return t.danger
  if (perm === 'dontAsk') return t.warning
  if (perm === 'acceptEdits') return t.success
  if (perm === 'plan') return t.info
  return t.dim
}
