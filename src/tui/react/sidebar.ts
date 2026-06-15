import type { Metrics, RuntimeInfo, SidebarItem, SidebarSection, ToolEvent } from './types'

const VALID_TONES = new Set(['text', 'muted', 'info', 'success', 'warning', 'danger'])

export function truncateSidebarValue(value: unknown, max = 28): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  if (max <= 3) return text.slice(0, Math.max(0, max))
  const room = max - 3
  const head = Math.ceil(room * 0.58)
  const tail = Math.max(0, room - head)
  return `${text.slice(0, head)}...${tail ? text.slice(-tail) : ''}`
}

export function formatCost(value: unknown): string {
  const cost = Number(value || 0)
  if (!Number.isFinite(cost) || cost <= 0) return '$0.00'
  if (cost < 0.1) return `$${cost.toFixed(4)}`
  return `$${cost.toFixed(2)}`
}

function formatTokens(value: unknown): string {
  const tokens = Number(value || 0)
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}m`
  if (tokens >= 10_000) return `${Math.round(tokens / 1000)}k`
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`
  return String(Math.round(tokens))
}

function normalizePercent(value: unknown): number {
  const percent = Number(value || 0)
  if (!Number.isFinite(percent)) return 0
  return Math.max(0, Math.min(100, Math.round(percent)))
}

function contextTone(percent: number): SidebarItem['tone'] {
  if (percent >= 90) return 'danger'
  if (percent >= 70) return 'warning'
  if (percent > 0) return 'success'
  return 'muted'
}

function toolTone(status?: ToolEvent['status']): SidebarItem['tone'] {
  if (status === 'running') return 'info'
  if (status === 'done') return 'success'
  if (status === 'failed' || status === 'denied') return 'danger'
  return 'muted'
}

function compactItem(item: SidebarItem): SidebarItem | null {
  const label = truncateSidebarValue(item?.label, 18)
  const value = truncateSidebarValue(item?.value, 32)
  if (!label && !value) return null
  const tone = VALID_TONES.has(String(item?.tone)) ? item.tone : 'text'
  return { label, value, tone }
}

function compactSection(section: SidebarSection | null | undefined): SidebarSection | null {
  if (!section || typeof section !== 'object') return null
  const id = truncateSidebarValue(section.id, 48)
  const title = truncateSidebarValue(section.title, 32)
  if (!id || !title) return null
  const items = (Array.isArray(section.items) ? section.items : [])
    .slice(0, 12)
    .map(compactItem)
    .filter(Boolean) as SidebarItem[]
  if (!items.length) return null
  return { id, title, items }
}

export function buildBuiltinSidebarSections({
  runtime,
  metrics,
  toolEvents = [],
}: {
  runtime: RuntimeInfo
  metrics: Metrics
  toolEvents?: ToolEvent[]
}): SidebarSection[] {
  const ctx = normalizePercent(metrics?.contextPercent)
  const recent = [...(toolEvents || [])].slice(-3).reverse()
  const lastTool = recent[0] || null

  return [
    {
      id: 'runtime',
      title: 'Runtime',
      items: [
        { label: 'model', value: runtime?.model || 'unknown', tone: 'info' },
        { label: 'provider', value: runtime?.providerName || 'provider', tone: 'muted' },
        { label: 'mode', value: `${runtime?.mode || 'default'} / ${runtime?.permissionMode || 'default'}`, tone: 'text' },
        { label: 'session', value: runtime?.sessionId || 'new', tone: 'muted' },
      ],
    },
    {
      id: 'context',
      title: 'Context',
      items: [
        { label: 'usage', value: `${ctx}%`, tone: contextTone(ctx) },
        { label: 'tokens', value: formatTokens(metrics?.tokens), tone: 'muted' },
        { label: 'cost', value: formatCost(metrics?.costUSD), tone: 'muted' },
        { label: 'compact', value: String(metrics?.compactCount || 0), tone: metrics?.compactCount ? 'info' : 'muted' },
      ],
    },
    {
      id: 'activity',
      title: 'Activity',
      items: [
        { label: 'running', value: String(metrics?.toolsRunning || 0), tone: metrics?.toolsRunning ? 'info' : 'muted' },
        { label: 'done', value: String(metrics?.toolsDone || 0), tone: metrics?.toolsDone ? 'success' : 'muted' },
        { label: 'last', value: metrics?.lastEvent || lastTool?.label || 'Ready', tone: toolTone(lastTool?.status) },
        ...recent.map((event) => ({
          label: event.name || 'tool',
          value: event.status,
          tone: toolTone(event.status),
        })),
      ],
    },
  ].map(compactSection).filter(Boolean) as SidebarSection[]
}

export function mergeSidebarSections(
  builtin: SidebarSection[] = [],
  custom: SidebarSection[] = [],
  maxSections = 6,
): SidebarSection[] {
  const byId = new Map<string, SidebarSection>()
  for (const section of builtin) {
    const compact = compactSection(section)
    if (compact) byId.set(compact.id, compact)
  }
  for (const section of custom) {
    const compact = compactSection(section)
    if (compact) byId.set(compact.id, compact)
  }
  return [...byId.values()].slice(0, Math.max(0, maxSections))
}
