export interface DisplayLineSlice {
  lines: string[]
  omitted: number
  total: number
  limit: number
}

const DEFAULT_DISPLAY_LINE_LIMIT = 40

export function splitDisplayLines(text = ''): string[] {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
}

export function normalizeDisplayLineLimit(maxLines = DEFAULT_DISPLAY_LINE_LIMIT): number {
  const limit = Math.floor(Number.isFinite(maxLines) ? maxLines : DEFAULT_DISPLAY_LINE_LIMIT)
  return Math.max(1, limit)
}

export function sliceDisplayLines(
  lines: string[] = [],
  maxLines = DEFAULT_DISPLAY_LINE_LIMIT,
): DisplayLineSlice {
  const safeLines = Array.isArray(lines) ? lines.map((line) => String(line ?? '')) : []
  const limit = normalizeDisplayLineLimit(maxLines)
  if (safeLines.length <= limit) {
    return { lines: safeLines, omitted: 0, total: safeLines.length, limit }
  }

  const visibleCount = Math.max(0, limit - 1)
  return {
    lines: safeLines.slice(0, visibleCount),
    omitted: safeLines.length - visibleCount,
    total: safeLines.length,
    limit,
  }
}

export function formatOmittedLines(count: number): string {
  const omitted = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0))
  return omitted > 0 ? `... ${omitted} more line(s) omitted in TUI view` : ''
}
