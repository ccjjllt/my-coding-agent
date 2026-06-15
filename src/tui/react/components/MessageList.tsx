// ============================================================
// MessageList.tsx — 消息流渲染（含流式助手/思考块）
// ============================================================

import { Box, Text } from 'ink'
import { useEffect, useRef } from 'react'
import type { UIMessage } from '../types'
import { getTheme } from '../theme'
import { MessageRow } from './MessageRow'

export function MessageList({
  messages,
  liveAssistant,
  liveThinking,
  width,
}: {
  messages: UIMessage[]
  liveAssistant: string
  liveThinking: string
  width: number
}) {
  const t = getTheme()
  const endRef = useRef<HTMLBoxElement>(null)
  useEffect(() => {
    // Ink 无 DOM scroll，这里仅占位；实际滚动由终端回卷处理。
  }, [messages.length, liveAssistant, liveThinking])

  return (
    <Box flexDirection="column">
      {messages.map((m) => (
        <MessageRow key={m.id} message={m} width={width} />
      ))}
      {liveThinking ? (
        <ThinkingLive text={liveThinking} />
      ) : null}
      {liveAssistant ? (
        <AssistantLive text={liveAssistant} model={null} />
      ) : null}
    </Box>
  )
}

function ThinkingLive({ text }: { text: string }) {
  const t = getTheme()
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={t.info.hex()} dim>{'✻ Thinking'}</Text>
      {text.split('\n').map((line, i) => (
        <Text key={i} color={t.dim.hex()} italic dim>{line}</Text>
      ))}
    </Box>
  )
}

function AssistantLive({ text, model }: { text: string; model: string | null }) {
  const t = getTheme()
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>{t.assistant('◂ Chovy')}</Text>
      {text.split('\n').map((line, i) => (
        <Text key={i} color={t.text.hex()}>{'  '}{line}</Text>
      ))}
    </Box>
  )
}
