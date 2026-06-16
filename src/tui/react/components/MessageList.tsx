// ============================================================
// MessageList.tsx — 消息流渲染（含流式助手/思考块）
// ============================================================

import { Box, Text } from 'ink'
import type { UIMessage } from '../types'
import { getTheme } from '../theme'
import { MessageRow } from './MessageRow'
import { GroupedToolMessage } from './GroupedToolMessage'
import { buildTimelineItems, getVisibleTimelineItems } from '../messageWindow'
import { formatOmittedLines, sliceDisplayLines, splitDisplayLines } from '../messageContent'

export function MessageList({
  messages,
  liveAssistant,
  liveThinking,
  width,
  maxItems = 18,
  maxContentLines = 40,
  scrollOffset = 0,
  groupToolThreshold = 3,
}: {
  messages: UIMessage[]
  liveAssistant: string
  liveThinking: string
  width: number
  maxItems?: number
  maxContentLines?: number
  scrollOffset?: number
  groupToolThreshold?: number
}) {
  const t = getTheme()
  const page = getVisibleTimelineItems(
    buildTimelineItems(messages, liveThinking, liveAssistant, { groupTools: true, groupToolThreshold }),
    scrollOffset,
    maxItems,
  )

  return (
    <Box flexDirection="column">
      {page.hasPrevious ? (
        <Text color={t.dim.hex()} dim>{`-- ${page.start} older item(s), PgUp to scroll --`}</Text>
      ) : null}
      {page.items.map((item) => (
        item.type === 'message' ? (
          <MessageRow key={item.key} message={item.message} width={width} maxContentLines={maxContentLines} />
        ) : item.type === 'tool-group' ? (
          <GroupedToolMessage key={item.key} messages={item.messages} />
        ) : item.type === 'thinking' ? (
          <ThinkingLive key={item.key} text={item.text} maxLines={maxContentLines} />
        ) : (
          <AssistantLive key={item.key} text={item.text} model={null} maxLines={maxContentLines} />
        )
      ))}
      {page.hasNext ? (
        <Text color={t.dim.hex()} dim>{`-- ${page.total - page.end} newer item(s), PgDn to return --`}</Text>
      ) : null}
    </Box>
  )
}

function LiveOmittedLine({ count, indent = '', placement = 'after' }: {
  count: number
  indent?: string
  placement?: 'before' | 'after'
}) {
  const t = getTheme()
  const text = formatOmittedLines(count, placement)
  if (!text) return null
  return <Text color={t.dim.hex()} dim>{indent}{text}</Text>
}

function ThinkingLive({ text, maxLines }: { text: string; maxLines: number }) {
  const t = getTheme()
  const sliced = sliceDisplayLines(splitDisplayLines(text), maxLines, { mode: 'tail' })
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={t.info.hex()} dim>{'✻ Thinking'}</Text>
      <LiveOmittedLine count={sliced.omitted} placement="before" />
      {sliced.lines.map((line, i) => (
        <Text key={i} color={t.dim.hex()} italic dim>{line}</Text>
      ))}
    </Box>
  )
}

function AssistantLive({ text, model, maxLines }: { text: string; model: string | null; maxLines: number }) {
  const t = getTheme()
  const sliced = sliceDisplayLines(splitDisplayLines(text), maxLines, { mode: 'tail' })
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>{t.assistant('◂ Chovy')}</Text>
      <LiveOmittedLine count={sliced.omitted} indent="  " placement="before" />
      {sliced.lines.map((line, i) => (
        <Text key={i} color={t.text.hex()}>{'  '}{line}</Text>
      ))}
    </Box>
  )
}
