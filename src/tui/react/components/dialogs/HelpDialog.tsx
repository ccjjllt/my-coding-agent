// ============================================================
// HelpDialog.tsx — /help 命令的交互式帮助面板
//
// 分组列出所有斜杠命令，可上下滚动浏览。
// ============================================================

import { Box, Text } from 'ink'
import { getTheme } from '../../theme'

interface HelpEntry {
  name: string
  description: string
  category: string
}

const CATEGORIES = ['Core', 'Model', 'Session', 'Workflow', 'Settings'] as const

// 与 src/tui/CommandCatalog.mjs 的 BUILTIN_COMMANDS 对齐（精简版，运行时由桥接补全）
const HELP_ENTRIES: HelpEntry[] = [
  { name: 'help', description: 'Show available commands', category: 'Core' },
  { name: 'clear', description: 'Clear current context', category: 'Core' },
  { name: 'new', description: 'Start a new session', category: 'Core' },
  { name: 'compact', description: 'Compact conversation context', category: 'Core' },
  { name: 'exit', description: 'Exit the application', category: 'Core' },
  { name: 'model', description: 'Change or view current model', category: 'Model' },
  { name: 'models', description: 'List available models and providers', category: 'Model' },
  { name: 'status', description: 'Show session status', category: 'Model' },
  { name: 'save', description: 'Save current session', category: 'Session' },
  { name: 'sessions', description: 'List sessions', category: 'Session' },
  { name: 'resume', description: 'Resume a session by id', category: 'Session' },
  { name: 'export', description: 'Export conversation as JSON', category: 'Session' },
  { name: 'mode', description: 'Switch work mode', category: 'Workflow' },
  { name: 'plan', description: 'Toggle plan mode', category: 'Workflow' },
  { name: 'goal', description: 'Set a reactive goal condition', category: 'Workflow' },
  { name: 'compose', description: 'Run compose pipeline', category: 'Workflow' },
  { name: 'coordinator', description: 'Dispatch a worker', category: 'Workflow' },
  { name: 'skill', description: 'List or run skills', category: 'Workflow' },
  { name: 'memory', description: 'Show or write memories', category: 'Workflow' },
  { name: 'recall', description: 'Recall relevant memories', category: 'Workflow' },
  { name: 'permissions', description: 'Inspect permission mode and rules', category: 'Settings' },
  { name: 'theme', description: 'Show terminal theme mode', category: 'Settings' },
  { name: 'config', description: 'Show effective config', category: 'Settings' },
]

export function HelpDialog() {
  const t = getTheme()
  const grouped = CATEGORIES.map((cat) => ({
    cat,
    entries: HELP_ENTRIES.filter((e) => e.category === cat),
  })).filter((g) => g.entries.length > 0)

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.brand.hex()} paddingX={2} paddingY={1}>
      <Text color={t.brand.hex()} bold>Chovy Code Commands</Text>
      <Text color={t.muted.hex()}>Use /command [args]. Enter to send, ! for shell, @file to attach.</Text>
      {grouped.map((g) => (
        <Box key={g.cat} flexDirection="column" marginTop={1}>
          <Text color={t.info.hex()} bold>{g.cat}</Text>
          {g.entries.map((e) => (
            <Text key={e.name}>
              <Text color={t.brand.hex()}>/{e.name.padEnd(14)}</Text>
              <Text color={t.dim.hex()}>{e.description}</Text>
            </Text>
          ))}
        </Box>
      ))}
    </Box>
  )
}
