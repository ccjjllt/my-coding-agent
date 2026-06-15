import { Box, Text } from 'ink'
import { getTheme } from '../../theme'
// @ts-ignore .mjs modules are bundled by the TUI build.
import { BUILTIN_COMMANDS, listCommandsByCategory } from '../../../CommandCatalog.mjs'

interface HelpEntry {
  name: string
  usage: string
  description: string
  category: string
  keybind?: string
}

interface HelpGroup {
  category: string
  entries: HelpEntry[]
}

type HelpRow =
  | { type: 'category'; key: string; label: string }
  | { type: 'command'; key: string; entry: HelpEntry }

function normalizeHelpEntry(command: any, category: string): HelpEntry {
  const name = String(command?.name || '').trim()
  return {
    name,
    usage: String(command?.usage || `/${name}`),
    description: String(command?.description || ''),
    category,
    keybind: command?.keybind ? String(command.keybind) : undefined,
  }
}

export function buildHelpGroups(commands: any[] = BUILTIN_COMMANDS): HelpGroup[] {
  const groups = listCommandsByCategory(commands)
  return Array.from(groups, ([category, entries]: [string, any[]]) => ({
    category,
    entries: entries.map((entry) => normalizeHelpEntry(entry, category)),
  })).filter((group) => group.entries.length > 0)
}

export function flattenHelpRows(groups: HelpGroup[] = buildHelpGroups()): HelpRow[] {
  const rows: HelpRow[] = []
  for (const group of groups) {
    rows.push({ type: 'category', key: `category:${group.category}`, label: group.category })
    for (const entry of group.entries) rows.push({ type: 'command', key: `command:${entry.name}`, entry })
  }
  return rows
}

export function clampHelpScroll(offset: number, rowCount: number, viewportRows: number): number {
  const maxOffset = Math.max(0, rowCount - Math.max(1, Math.floor(viewportRows || 1)))
  const next = Math.floor(Number.isFinite(offset) ? offset : 0)
  return Math.max(0, Math.min(maxOffset, next))
}

export function getVisibleHelpRows(rows: HelpRow[], offset = 0, viewportRows = 18) {
  const limit = Math.max(1, Math.floor(viewportRows || 1))
  const start = clampHelpScroll(offset, rows.length, limit)
  const end = Math.min(rows.length, start + limit)
  return {
    rows: rows.slice(start, end),
    start,
    end,
    total: rows.length,
    hasPrevious: start > 0,
    hasNext: end < rows.length,
  }
}

export function HelpDialog({
  width = 92,
  maxRows = 18,
  scrollOffset = 0,
  groups = buildHelpGroups(),
}: {
  width?: number
  maxRows?: number
  scrollOffset?: number
  groups?: HelpGroup[]
}) {
  const t = getTheme()
  const page = getVisibleHelpRows(flattenHelpRows(groups), scrollOffset, maxRows)
  const panelWidth = Math.max(58, Math.min(width - 2, 112))
  const commandWidth = panelWidth >= 96 ? 34 : 28
  const keybindWidth = panelWidth >= 96 ? 13 : 0

  return (
    <Box flexDirection="column" width={panelWidth} borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Chovy Code Commands</Text>
      <Text color={t.muted.hex()}>Full runtime catalog | ! shell | @file</Text>
      {page.rows.map((row) => (
        row.type === 'category' ? (
          <Text key={row.key} color={t.info.hex()} bold>{row.label}</Text>
        ) : (
          <Text key={row.key}>
            <Text color={t.brand.hex()}>{row.entry.usage.padEnd(commandWidth)}</Text>
            {keybindWidth ? (
              <Text color={t.warning.hex()}>{(row.entry.keybind || '').padEnd(keybindWidth)}</Text>
            ) : null}
            <Text color={t.dim.hex()}>{row.entry.description}</Text>
          </Text>
        )
      ))}
      <Text color={t.muted.hex()}>
        {page.total ? `${page.start + 1}-${page.end} / ${page.total}` : 'No commands'}
        {page.hasPrevious ? '  Up/PgUp' : ''}
        {page.hasNext ? '  Down/PgDn' : ''}
        {'  Esc/q close'}
      </Text>
    </Box>
  )
}
