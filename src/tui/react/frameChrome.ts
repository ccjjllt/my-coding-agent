import type { RuntimeInfo } from './types'
import { truncateStatusValue } from './statusLine'

export interface HeaderView {
  brand: string
  version: string
  mode: string
  provider: string
  rule: string
  text: string
}

export interface PromptHintView {
  hint: string
  modeBadge: string
  permissionBadge: string
  spacer: string
  text: string
}

function normalizeWidth(width = 100): number {
  return Math.max(1, Math.floor(Number.isFinite(width) ? width : 100))
}

function joinVisible(parts: string[]): string {
  return parts.filter(Boolean).join(' ')
}

export function buildHeaderView({
  version,
  runtime,
  width = 100,
}: {
  version: string
  runtime: RuntimeInfo
  width?: number
}): HeaderView {
  const target = normalizeWidth(width)
  const brand = 'Chovy Code'
  const versionRaw = truncateStatusValue(`v${version || '0.0.0'}`, 14)
  const modeRaw = `${runtime?.mode || 'default'}/${runtime?.permissionMode || 'default'}`
  const providerRaw = runtime?.providerName || 'provider'
  const rule = '-'.repeat(Math.max(1, Math.min(target, 120)))

  const candidates = [
    {
      version: versionRaw,
      mode: truncateStatusValue(modeRaw, 22),
      provider: truncateStatusValue(providerRaw, Math.max(6, target - brand.length - versionRaw.length - 28)),
    },
    {
      version: versionRaw,
      mode: truncateStatusValue(modeRaw, Math.max(6, target - brand.length - versionRaw.length - 3)),
      provider: '',
    },
    {
      version: versionRaw,
      mode: '',
      provider: '',
    },
  ]

  for (const candidate of candidates) {
    const text = joinVisible([brand, candidate.version, candidate.mode, candidate.provider])
    if (text.length <= target) {
      return { brand, rule, text, ...candidate }
    }
  }

  const fallback = truncateStatusValue(brand, target)
  return { brand: fallback, version: '', mode: '', provider: '', rule, text: fallback }
}

export function buildPromptHintView({
  mode,
  permissionMode,
  width = 100,
}: {
  mode: string
  permissionMode: string
  width?: number
}): PromptHintView {
  const target = normalizeWidth(width)
  const modeBadge = `[${truncateStatusValue(mode || 'default', 14)}]`
  const permissionBadge = `[${truncateStatusValue(permissionMode || 'default', 18)}]`
  const badgeText = `${modeBadge} ${permissionBadge}`
  const hints = [
    'Enter send | Up history | Ctrl+J newline | / commands | @file | Ctrl+C',
    'Enter send | Up history | Ctrl+J newline | / | @file | Ctrl+C',
    'Enter send | Ctrl+J newline | / | ! | @file | Ctrl+C',
    'Enter | Ctrl+J | / | ! | @ | Ctrl+C',
    'Enter | /help',
    '',
  ]

  for (const hint of hints) {
    const spacer = hint ? '  ' : ''
    const text = `${hint}${spacer}${badgeText}`
    if (text.length <= target) return { hint, modeBadge, permissionBadge, spacer, text }
  }

  const fallback = truncateStatusValue(badgeText, target)
  return { hint: '', modeBadge: fallback, permissionBadge: '', spacer: '', text: fallback }
}
