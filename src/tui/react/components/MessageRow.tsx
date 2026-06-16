// ============================================================
// MessageRow.tsx — 单条消息渲染（按 kind 分发）
//
// 对标 cc-haha 的多消息组件：根据 kind 走不同的视觉样式。
//   - user/assistant/system：角色图标 + 内容（助手走 markdown）
//   - diff：彩色 +/- 行（U1）
//   - thinking：折叠式推理块（D5）
//   - tool：等宽框（U2 结构化）
//   - error/danger：红色
// ============================================================

import { Box, Text } from 'ink'
import type { UIMessage } from '../types'
import { getTheme } from '../theme'
import { renderMarkdownLines } from '../markdown'
import { formatOmittedLines, sliceDisplayLines, splitDisplayLines } from '../messageContent'
import { TodoMessage, looksLikeTodos } from './TodoMessage'

export function MessageRow({
  message,
  width,
  maxContentLines = 40,
}: {
  message: UIMessage
  width: number
  maxContentLines?: number
}) {
  const t = getTheme()
  const isUser = message.role === 'user'
  const isSystem = message.role === 'system'

  // 角色图标与名称
  const icon = isUser ? '▸' : isSystem ? '◌' : '◂'
  const roleStyle = isUser ? t.user : isSystem ? t.system : t.assistant
  const roleName = isUser ? 'You' : isSystem ? 'System' : 'Chovy'

  const kindTag = message.kind && message.kind !== 'text' && message.kind !== 'streaming'
    ? ` [${message.kind}]` : ''

  return (
    <Box flexDirection="column" marginBottom={message.kind === 'diff' ? 0 : 0}>
      <Box>
        <Text>
          {roleStyle(`${icon} ${roleName}`)}
          {kindTag ? <Text color={t.muted.hex()} dim>{kindTag}</Text> : null}
        </Text>
      </Box>

      {/* 内容区：按 kind 分发 */}
      {message.kind === 'diff' ? (
        <DiffContent text={message.content} maxLines={maxContentLines} />
      ) : message.kind === 'thinking' ? (
        <ThinkingContent text={message.content} maxLines={maxContentLines} />
      ) : message.kind === 'tool' && looksLikeTodos(message.content) ? (
        <TodoMessage content={message.content} />
      ) : message.kind === 'tool' ? (
        <ToolContent text={message.content} maxLines={maxContentLines} />
      ) : isUser || isSystem ? (
        <PlainTextContent text={message.content} indent maxLines={maxContentLines} />
      ) : (
        <MarkdownContent text={message.content} maxLines={maxContentLines} />
      )}

      {/* 元信息：model · tokens */}
      {(message.model || message.tokens) ? (
        <Text color={t.dim.hex()} dim>
          {'  '}{message.model ? message.model : ''}{message.model && message.tokens ? ' · ' : ''}{message.tokens ? `${message.tokens} tok` : ''}
        </Text>
      ) : null}
    </Box>
  )
}

/** 普通文本（用户/系统），缩进显示。 */
function OmittedLine({ count, indent = '' }: { count: number; indent?: string }) {
  const t = getTheme()
  const text = formatOmittedLines(count)
  if (!text) return null
  return <Text color={t.dim.hex()} dim>{indent}{text}</Text>
}

function PlainTextContent({ text, indent, maxLines }: { text: string; indent?: boolean; maxLines: number }) {
  const t = getTheme()
  const pad = indent ? '  ' : ''
  const sliced = sliceDisplayLines(splitDisplayLines(text), maxLines)
  return (
    <Box flexDirection="column">
      {sliced.lines.map((line, i) => (
        <Text key={i} color={t.text.hex()}>{pad}{line}</Text>
      ))}
      <OmittedLine count={sliced.omitted} indent={pad} />
    </Box>
  )
}

/** 助手 markdown 内容。 */
function MarkdownContent({ text, maxLines }: { text: string; maxLines: number }) {
  const sliced = sliceDisplayLines(renderMarkdownLines(text), maxLines)
  return (
    <Box flexDirection="column">
      {sliced.lines.map((line, i) => (
        <Text key={i}>{line}</Text>
      ))}
      <OmittedLine count={sliced.omitted} />
    </Box>
  )
}

/** 彩色 diff（U1：编辑类工具）。 */
function DiffContent({ text, maxLines }: { text: string; maxLines: number }) {
  const t = getTheme()
  const sliced = sliceDisplayLines(splitDisplayLines(text), maxLines)
  return (
    <Box flexDirection="column">
      {sliced.lines.map((line, i) => {
        if (line.startsWith('@@')) return <Text key={i} color={t.dim.hex()} bold>{'  '}{line}</Text>
        if (line.startsWith('+')) return <Text key={i} color={t.success.hex()}>{'  '}{line}</Text>
        if (line.startsWith('-')) return <Text key={i} color={t.danger.hex()}>{'  '}{line}</Text>
        return <Text key={i} color={t.dim.hex()}>{'  '}{line}</Text>
      })}
      <OmittedLine count={sliced.omitted} indent="  " />
    </Box>
  )
}

/** 思考/推理块（D5）：dim 斜体风，与正文区分。 */
function ThinkingContent({ text, maxLines }: { text: string; maxLines: number }) {
  const t = getTheme()
  const sliced = sliceDisplayLines(splitDisplayLines(text), maxLines, { mode: 'tail' })
  return (
    <Box flexDirection="column" marginY={0}>
      <Text color={t.info.hex()} dim>{'  '}✻ Thinking</Text>
      {sliced.lines.map((line, i) => (
        <Text key={i} color={t.dim.hex()} italic dim>{'  '}{line}</Text>
      ))}
      <OmittedLine count={sliced.omitted} indent="  " />
    </Box>
  )
}

/** 工具结果（U2：等宽框，已是预格式化文本）。 */
function ToolContent({ text, maxLines }: { text: string; maxLines: number }) {
  const t = getTheme()
  const sliced = sliceDisplayLines(splitDisplayLines(text), maxLines)
  return (
    <Box flexDirection="column">
      {sliced.lines.map((line, i) => (
        <Text key={i} color={t.text.hex()}>{'  '}{line}</Text>
      ))}
      <OmittedLine count={sliced.omitted} indent="  " />
    </Box>
  )
}
