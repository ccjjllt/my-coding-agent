import type { Metrics, RuntimeInfo } from './types'

export type StatusCellTone = 'brand' | 'text' | 'dim' | 'muted' | 'info' | 'success' | 'warning' | 'danger'

export interface StatusCell {
  /** Stable id for tests / sidebar reuse. */
  id: string
  /** Plain text content of this cell. */
  text: string
  /** Suggested rendering tone, mapped to theme colors by the renderer. */
  tone: StatusCellTone
  /** Higher = more important; cells with lower priority are dropped first
   *  when the line does not fit. */
  priority: number
  /** Bold rendering hint. */
  bold?: boolean
}

export interface StatusLineView {
  model: string
  provider: string
  mode: string
  spacer: string
  contextPrefix: string
  contextBar: string
  tail: string
  contextPercent: number
  text: string
  /**
   * Ordered list of cells used by the React renderer for rich rendering.
   * Older callers can still rely on the legacy fields above.
   */
  cells: StatusCell[]
}

export function truncateStatusValue(value: unknown, max = 20): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  const limit = Math.max(0, Math.floor(Number.isFinite(max) ? max : 20))
  if (text.length <= limit) return text
  if (limit <= 3) return text.slice(0, limit)
  const room = limit - 3
  const head = Math.ceil(room * 0.6)
  const tail = Math.max(0, room - head)
  return `${text.slice(0, head)}...${tail ? text.slice(-tail) : ''}`
}

export function normalizeStatusPercent(value: unknown): number {
  const percent = Number(value || 0)
  if (!Number.isFinite(percent)) return 0
  return Math.max(0, Math.min(100, Math.round(percent)))
}

export function formatStatusCost(value: unknown): string {
  const cost = Number(value || 0)
  if (!Number.isFinite(cost) || cost <= 0) return '$0.00'
  if (cost < 0.1) return `$${cost.toFixed(4)}`
  return `$${cost.toFixed(2)}`
}

export function formatStatusTokens(value: unknown): string {
  const tokens = Number(value || 0)
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}m`
  if (tokens >= 10_000) return `${Math.round(tokens / 1000)}k`
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`
  return String(Math.round(tokens))
}

function buildContextBar(percent: number, width: number): string {
  const barLen = width < 72 ? 6 : 10
  const filled = Math.min(barLen, Math.round(percent / 100 * barLen))
  return `[${'#'.repeat(filled)}${'-'.repeat(barLen - filled)}]`
}

function buildStatusCells(metrics: Metrics, runtime: RuntimeInfo): StatusCell[] {
  const percent = normalizeStatusPercent(metrics?.contextPercent)
  const session = runtime?.sessionId ? String(runtime.sessionId).slice(0, 8) : 'new'
  const inputTokens = formatStatusTokens(metrics?.inputTokens)
  const outputTokens = formatStatusTokens(metrics?.outputTokens)
  const cost = formatStatusCost(metrics?.costUSD)
  const ctxTone: StatusCellTone = percent >= 90 ? 'danger' : percent >= 70 ? 'warning' : 'success'
  const compact = metrics?.compactCount || 0

  const cells: StatusCell[] = [
    { id: 'model', text: String(runtime?.model || 'model'), tone: 'brand', priority: 100, bold: true },
  ]
  if (runtime?.providerName) {
    const key = runtime?.providerKey ? `[${runtime.providerKey}]` : ''
    cells.push({ id: 'provider', text: `${runtime.providerName}${key ? ' ' + key : ''}`, tone: 'dim', priority: 80 })
  }
  cells.push({ id: 'mode', text: `${runtime?.mode || 'default'}/${runtime?.permissionMode || 'default'}`, tone: 'dim', priority: 70 })
  cells.push({ id: 'ctx', text: `ctx ${percent}%`, tone: ctxTone, priority: 90 })
  if (metrics?.inputTokens || metrics?.outputTokens) {
    cells.push({ id: 'tokens', text: `${inputTokens}/${outputTokens} tok`, tone: 'dim', priority: 60 })
  } else if (metrics?.tokens) {
    cells.push({ id: 'tokens', text: `${formatStatusTokens(metrics.tokens)} tok`, tone: 'dim', priority: 55 })
  }
  cells.push({ id: 'cost', text: cost, tone: 'dim', priority: 50 })
  if (compact > 0) cells.push({ id: 'compact', text: `cmp ${compact}`, tone: 'info', priority: 40 })
  cells.push({ id: 'session', text: `s:${session}`, tone: 'muted', priority: 30 })
  return cells
}

/**
 * Greedily drop low-priority cells until the joined line fits the requested
 * width. Joiner is " | ". Always keep at least the highest-priority cell.
 */
export function fitStatusCells(cells: StatusCell[], width: number, joiner = ' | '): StatusCell[] {
  const sorted = [...cells].sort((a, b) => a.priority - b.priority)
  const visible = new Set(cells.map((_c, i) => i))
  const lineWidth = () => {
    const order = cells.filter((_, i) => visible.has(i))
    return order.map((c) => c.text).join(joiner).length
  }
  while (lineWidth() > width && sorted.length > 1) {
    const drop = sorted.shift()
    if (!drop) break
    const idx = cells.indexOf(drop)
    if (idx >= 0) visible.delete(idx)
    if (visible.size <= 1) break
  }
  return cells.filter((_, i) => visible.has(i))
}

function buildTailVariants(metrics: Metrics, session: string, percent: number, width: number): Array<{
  contextPrefix: string
  contextBar: string
  tail: string
}> {
  const fullTokens = String(Math.max(0, Math.round(Number(metrics.tokens || 0))))
  const compactTokens = formatStatusTokens(metrics.tokens)
  const cost = formatStatusCost(metrics.costUSD)
  const bar = buildContextBar(percent, width)
  return [
    { contextPrefix: 'ctx ', contextBar: bar, tail: ` ${percent}% | ${fullTokens} tok | ${cost} | s:${session}` },
    { contextPrefix: 'ctx ', contextBar: buildContextBar(percent, 60), tail: ` ${percent}% | ${compactTokens} tok | ${cost} | s:${session}` },
    { contextPrefix: '', contextBar: '', tail: `ctx ${percent}% | ${compactTokens}t | ${cost} | s:${session}` },
    { contextPrefix: '', contextBar: '', tail: `ctx ${percent}% | ${compactTokens}t` },
  ]
}

export function buildStatusLineView({
  metrics,
  runtime,
  width = 100,
}: {
  metrics: Metrics
  runtime: RuntimeInfo
  width?: number
}): StatusLineView {
  const targetWidth = Math.max(20, Math.floor(Number.isFinite(width) ? width : 100))
  const percent = normalizeStatusPercent(metrics?.contextPercent)
  const session = runtime?.sessionId ? String(runtime.sessionId).slice(0, 8) : 'new'
  const modeRaw = `${runtime?.mode || 'default'}/${runtime?.permissionMode || 'default'}`
  const modelRaw = runtime?.model || 'model'
  const providerRaw = runtime?.providerName || 'provider'
  const separators = ' | '.length * 2
  const variants = buildTailVariants(metrics, session, percent, targetWidth)

  const cells = fitStatusCells(buildStatusCells(metrics, runtime), targetWidth)

  for (const variant of variants) {
    const spacer = targetWidth >= 72 ? '    ' : '  '
    const fixed = separators + spacer.length + variant.contextPrefix.length + variant.contextBar.length + variant.tail.length
    const available = targetWidth - fixed
    if (available < 10) continue

    const modelMax = Math.max(4, Math.min(28, Math.floor(available * 0.48)))
    const providerMax = Math.max(3, Math.min(18, Math.floor(available * 0.24)))
    const modeMax = Math.max(3, available - modelMax - providerMax)
    const model = truncateStatusValue(modelRaw, modelMax)
    const provider = truncateStatusValue(providerRaw, providerMax)
    const mode = truncateStatusValue(modeRaw, modeMax)
    const text = `${model} | ${provider} | ${mode}${spacer}${variant.contextPrefix}${variant.contextBar}${variant.tail}`
    if (text.length <= targetWidth) {
      return { ...variant, model, provider, mode, spacer, contextPercent: percent, text, cells }
    }
  }

  const fallback = truncateStatusValue(`${modelRaw} | ${providerRaw} | ${modeRaw} ctx ${percent}%`, targetWidth)
  return {
    model: fallback,
    provider: '',
    mode: '',
    spacer: '',
    contextPrefix: '',
    contextBar: '',
    tail: '',
    contextPercent: percent,
    text: fallback,
    cells,
  }
}
