import type { Metrics, RuntimeInfo } from './types'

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
      return { ...variant, model, provider, mode, spacer, contextPercent: percent, text }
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
  }
}
