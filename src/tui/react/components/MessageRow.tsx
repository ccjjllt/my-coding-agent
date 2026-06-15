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
import { TodoMessage, looksLikeTodos } from './TodoMessage'

export function MessageRow({ message, width }: { message: UIMessage; width: number }) {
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
        <DiffContent text={message.content} />
      ) : message.kind === 'thinking' ? (
        <ThinkingContent text={message.content} />
      ) : message.kind === 'tool' && looksLikeTodos(message.content) ? (
        <TodoMessage content={message.content} />
      ) : message.kind === 'tool' ? (
        <ToolContent text={message.content} />
      ) : isUser || isSystem ? (
        <PlainTextContent text={message.content} indent />
      ) : (
        <MarkdownContent text={message.content} />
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
function PlainTextContent({ text, indent }: { text: string; indent?: boolean }) {
  const t = getTheme()
  const pad = indent ? '  ' : ''
  return (
    <Box flexDirection="column">
      {text.split('\n').map((line, i) => (
        <Text key={i} color={t.text.hex()}>{pad}{line}</Text>
      ))}
    </Box>
  )
}

/** 助手 markdown 内容。 */
function MarkdownContent({ text }: { text: string }) {
  const lines = renderMarkdownLines(text)
  return (
    <Box flexDirection="column">
      {lines.map((line, i) => (
        <Text key={i}>{line}</Text>
      ))}
    </Box>
  )
}

/** 彩色 diff（U1：编辑类工具）。 */
function DiffContent({ text }: { text: string }) {
  const t = getTheme()
  return (
    <Box flexDirection="column">
      {text.split('\n').map((line, i) => {
        if (line.startsWith('@@')) return <Text key={i} color={t.dim.hex()} bold>{'  '}{line}</Text>
        if (line.startsWith('+')) return <Text key={i} color={t.success.hex()}>{'  '}{line}</Text>
        if (line.startsWith('-')) return <Text key={i} color={t.danger.hex()}>{'  '}{line}</Text>
        return <Text key={i} color={t.dim.hex()}>{'  '}{line}</Text>
      })}
    </Box>
  )
}

/** 思考/推理块（D5）：dim 斜体风，与正文区分。 */
function ThinkingContent({ text }: { text: string }) {
  const t = getTheme()
  return (
    <Box flexDirection="column" marginY={0}>
      <Text color={t.info.hex()} dim>{'  '}✻ Thinking</Text>
      {text.split('\n').map((line, i) => (
        <Text key={i} color={t.dim.hex()} italic dim>{'  '}{line}</Text>
      ))}
    </Box>
  )
}

/** 工具结果（U2：等宽框，已是预格式化文本）。 */
function ToolContent({ text }: { text: string }) {
  const t = getTheme()
  return (
    <Box flexDirection="column">
      {text.split('\n').map((line, i) => (
        <Text key={i} color={t.text.hex()}>{'  '}{line}</Text>
      ))}
    </Box>
  )
}
