// ============================================================
// autocomplete.ts
// Shared React TUI autocomplete helpers for slash commands and @files.
// ============================================================

import type { Suggestion } from './types'

export const emptySuggestion: Suggestion = {
  visible: false,
  type: null,
  items: [],
  selectedIndex: 0,
  trigger: null,
}

export function detectCommandTrigger(text: string, cursorPos = String(text || '').length) {
  const value = String(text || '')
  const before = value.slice(0, cursorPos)
  const lineStart = Math.max(before.lastIndexOf('\n') + 1, 0)
  const line = before.slice(lineStart)
  if (!line.startsWith('/')) return null
  if (/\s/.test(line)) return null
  return { query: line.slice(1), start: lineStart, end: cursorPos }
}

export async function resolveInputSuggestion(
  text: string,
  {
    slash,
    fileRef,
    cursorPos = String(text || '').length,
    limit = 6,
  }: {
    slash?: { getSuggestions?: (query: string) => any[] } | null
    fileRef?: { detect?: (text: string, cursorPos: number) => any; search?: (query: string) => Promise<any[]> } | null
    cursorPos?: number
    limit?: number
  } = {},
): Promise<Suggestion> {
  const value = String(text || '')
  const fileTrigger = fileRef?.detect?.(value, cursorPos)
  if (fileTrigger) {
    const items = await (fileRef.search?.(fileTrigger.query) || Promise.resolve([]))
    return {
      visible: items.length > 0,
      type: 'file',
      items: items.slice(0, limit),
      selectedIndex: 0,
      trigger: fileTrigger,
    }
  }

  const commandTrigger = detectCommandTrigger(value, cursorPos)
  if (commandTrigger) {
    const items = slash?.getSuggestions?.(commandTrigger.query) || []
    return {
      visible: items.length > 0,
      type: 'command',
      items: items.slice(0, limit),
      selectedIndex: 0,
      trigger: commandTrigger,
    }
  }

  return { ...emptySuggestion }
}

export function moveSuggestionSelection(suggestion: Suggestion, delta: number): Suggestion {
  if (!suggestion.visible || suggestion.items.length === 0) return suggestion
  const selectedIndex = Math.max(
    0,
    Math.min(suggestion.items.length - 1, suggestion.selectedIndex + delta),
  )
  return { ...suggestion, selectedIndex }
}

export function acceptSuggestion(text: string, suggestion: Suggestion): string {
  const selected = suggestion.items[suggestion.selectedIndex]
  const trigger = suggestion.trigger
  if (!selected || !trigger) return text

  const value = suggestion.type === 'file'
    ? `@${selected.displayPath || selected.relativePath || selected.name || ''}`
    : `/${selected.name || ''}`
  const suffix = suggestion.type === 'command' ? ' ' : ''
  return String(text || '').slice(0, trigger.start) + value + suffix + String(text || '').slice(trigger.end)
}

