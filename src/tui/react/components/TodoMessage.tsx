// ============================================================
// TodoMessage.tsx — TodoWrite / 任务清单可视化（对标 cc-haha TaskListV2）
//
// 渲染 markdown 复选框（- [ ] / - [x]）为彩色清单，并统计进度。
// TodoWrite 工具把结果写成 markdown，这里解析为可视化。
// ============================================================

import { Box, Text } from 'ink'
import { useMemo } from 'react'
import { getTheme } from '../theme'

interface TodoItem {
  text: string
  done: boolean
}

function parseTodos(markdown: string): TodoItem[] {
  const items: TodoItem[] = []
  for (const line of markdown.split('\n')) {
    // - [ ] task / - [x] task / * [ ] task
    const m = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line)
    if (m) {
      items.push({ done: m[1].toLowerCase() === 'x', text: m[2].trim() })
    }
  }
  return items
}

export function TodoMessage({ content }: { content: string }) {
  const t = getTheme()
  const items = useMemo(() => parseTodos(content), [content])

  if (items.length === 0) return null

  const done = items.filter((i) => i.done).length
  const total = items.length
  const pct = total > 0 ? Math.round((done / total) * 100) : 0

  return (
    <Box flexDirection="column" marginY={0}>
      <Box>
        <Text color={t.brand.hex()} bold>✓ Todos</Text>
        <Text color={t.dim.hex()}> {done}/{total} ({pct}%)</Text>
      </Box>
      {items.map((item, i) => (
        <Text key={i}>
          <Text color={item.done ? t.success.hex() : t.dim.hex()}>
            {item.done ? '✓' : '○'}
          </Text>
          <Text color={item.done ? t.dim.hex() : t.text.hex()}>{' '}{item.text}</Text>
        </Text>
      ))}
    </Box>
  )
}

/** 判断内容是否像 todo markdown（用于 kind 分发）。 */
export function looksLikeTodos(content: string): boolean {
  return /(^|\n)\s*[-*]\s+\[[ xX]\]\s+/.test(content)
}
