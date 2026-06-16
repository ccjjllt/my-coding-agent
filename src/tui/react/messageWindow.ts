import type { UIMessage } from './types'

export type TimelineItem =
  | { type: 'message'; key: string; message: UIMessage }
  | { type: 'tool-group'; key: string; messages: UIMessage[] }
  | { type: 'thinking'; key: string; text: string }
  | { type: 'assistant-live'; key: string; text: string }

export function buildTimelineItems(
  messages: UIMessage[] = [],
  liveThinking = '',
  liveAssistant = '',
  options: { groupTools?: boolean; groupToolThreshold?: number } = {},
): TimelineItem[] {
  const groupTools = options.groupTools !== false
  const threshold = Math.max(2, options.groupToolThreshold ?? 3)
  const items: TimelineItem[] = []
  let i = 0
  while (i < messages.length) {
    const message = messages[i]
    if (groupTools && message.kind === 'tool') {
      let j = i
      const run: UIMessage[] = []
      while (j < messages.length && messages[j].kind === 'tool') {
        run.push(messages[j])
        j++
      }
      if (run.length >= threshold) {
        items.push({ type: 'tool-group', key: `tools:${run[0].id}-${run[run.length - 1].id}`, messages: run })
      } else {
        for (const m of run) items.push({ type: 'message', key: `message:${m.id}`, message: m })
      }
      i = j
      continue
    }
    items.push({ type: 'message', key: `message:${message.id}`, message })
    i++
  }
  if (liveThinking) items.push({ type: 'thinking', key: 'live:thinking', text: liveThinking })
  if (liveAssistant) items.push({ type: 'assistant-live', key: 'live:assistant', text: liveAssistant })
  return items
}

export function clampMessageScroll(offset: number, itemCount: number, viewportItems: number): number {
  const maxOffset = Math.max(0, Math.floor(itemCount || 0) - Math.max(1, Math.floor(viewportItems || 1)))
  const next = Math.floor(Number.isFinite(offset) ? offset : 0)
  return Math.max(0, Math.min(maxOffset, next))
}

export function getVisibleTimelineItems(items: TimelineItem[] = [], scrollOffset = 0, viewportItems = 18) {
  const limit = Math.max(1, Math.floor(viewportItems || 1))
  const offset = clampMessageScroll(scrollOffset, items.length, limit)
  const end = Math.max(0, items.length - offset)
  const start = Math.max(0, end - limit)
  return {
    items: items.slice(start, end),
    start,
    end,
    total: items.length,
    offset,
    hasPrevious: start > 0,
    hasNext: end < items.length,
  }
}
