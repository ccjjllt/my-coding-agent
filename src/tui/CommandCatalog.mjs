// ============================================================
// Shared command metadata for slash commands, help, and keybinds.
// ============================================================

export const COMMAND_CATEGORIES = {
  CORE: 'Core',
  MODEL: 'Model',
  TOKENS: 'Tokens',
  SESSION: 'Session',
  WORKFLOW: 'Workflow',
  SETTINGS: 'Settings',
}

export const BUILTIN_COMMANDS = [
  { name: 'help', description: 'Show available commands', category: COMMAND_CATEGORIES.CORE, method: 'cmdHelp', keybind: '<leader>h' },
  { name: 'clear', description: 'Clear current context', aliases: ['reset'], category: COMMAND_CATEGORIES.CORE, method: 'cmdClear' },
  { name: 'new', description: 'Start a new session', aliases: ['restart'], category: COMMAND_CATEGORIES.CORE, method: 'cmdNew', keybind: '<leader>n' },
  { name: 'compact', description: 'Compact conversation context', aliases: ['summarize'], category: COMMAND_CATEGORIES.CORE, method: 'cmdCompact', usage: '/compact [instruction]', keybind: '<leader>c' },
  { name: 'history', description: 'Show conversation history', category: COMMAND_CATEGORIES.CORE, method: 'cmdHistory' },
  { name: 'delete', description: 'Delete selected turns', category: COMMAND_CATEGORIES.CORE, method: 'cmdDelete' },
  { name: 'exit', description: 'Exit the application', aliases: ['quit', 'q'], category: COMMAND_CATEGORIES.CORE, method: 'handleClose', keybind: '<leader>q' },

  { name: 'model', description: 'Change or view current model', category: COMMAND_CATEGORIES.MODEL, method: 'cmdModel', usage: '/model [name]', keybind: '<leader>m' },
  { name: 'models', description: 'List available models and providers', aliases: ['providers'], category: COMMAND_CATEGORIES.MODEL, method: 'cmdProviders' },
  { name: 'provider', description: 'Show current provider', category: COMMAND_CATEGORIES.MODEL, method: 'cmdProvider' },
  { name: 'status', description: 'Show session status', category: COMMAND_CATEGORIES.MODEL, method: 'cmdStatus', keybind: '<leader>s' },
  { name: 'tools', description: 'List active tools for the current mode', category: COMMAND_CATEGORIES.MODEL, method: 'cmdTools' },

  { name: 'context', description: 'Show context usage', category: COMMAND_CATEGORIES.TOKENS, method: 'cmdContext' },
  { name: 'cost', description: 'Show token usage', aliases: ['stats', 'usage'], category: COMMAND_CATEGORIES.TOKENS, method: 'cmdCost' },

  { name: 'save', description: 'Save current session', category: COMMAND_CATEGORIES.SESSION, method: 'cmdSave' },
  { name: 'sessions', description: 'List sessions', category: COMMAND_CATEGORIES.SESSION, method: 'cmdSessions', keybind: '<leader>l' },
  { name: 'resume', description: 'Resume a session by id', category: COMMAND_CATEGORIES.SESSION, method: 'cmdResume', usage: '/resume <session-id>' },
  { name: 'continue', description: 'Continue the latest session', category: COMMAND_CATEGORIES.SESSION, method: 'cmdContinue' },
  { name: 'export', description: 'Export conversation as JSON', category: COMMAND_CATEGORIES.SESSION, method: 'cmdExport', usage: '/export [path]', keybind: '<leader>x' },
  { name: 'rename', description: 'Rename current session', category: COMMAND_CATEGORIES.SESSION, method: 'cmdRename', usage: '/rename <name>' },
  { name: 'copy', description: 'Copy last response', category: COMMAND_CATEGORIES.SESSION, method: 'cmdCopy', keybind: '<leader>y' },
  { name: 'diff', description: 'Show git diff', category: COMMAND_CATEGORIES.SESSION, method: 'cmdDiff', usage: '/diff [path]' },
  { name: 'branch', description: 'Branch current conversation state', category: COMMAND_CATEGORIES.SESSION, method: 'cmdBranch' },
  { name: 'rewind', description: 'Rewind to a previous turn', aliases: ['undo'], category: COMMAND_CATEGORIES.SESSION, method: 'cmdRewind', keybind: '<leader>u' },
  { name: 'redo', description: 'Redo after undo when supported', category: COMMAND_CATEGORIES.SESSION, method: 'cmdRedo', keybind: '<leader>r' },

  { name: 'mode', description: 'Switch work mode', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdMode', usage: '/mode [name]' },
  { name: 'plan', description: 'Toggle plan mode', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdPlan' },
  { name: 'think', description: 'Set thinking/system hint', aliases: ['thinking'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdThink', usage: '/think [text|off]' },
  { name: 'review', description: 'Review changes', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdReview', usage: '/review [path]' },
  { name: 'init', description: 'Create AGENTS.md project guidance', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdInit', keybind: '<leader>i' },
  { name: 'goal', description: 'Set, view, or clear a reactive goal condition', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdGoal', usage: '/goal [condition|off]' },
  { name: 'memory', description: 'Show or write session memories', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdMemory', usage: '/memory [write <text>]' },
  { name: 'dream', description: 'Run memory consolidation', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdDream' },
  { name: 'distill', description: 'Mine repeated workflows', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdDistill' },
  { name: 'recall', description: 'Recall relevant memories', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdRecall', usage: '/recall <query>' },
  { name: 'compose', description: 'Run compose pipeline', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdCompose', usage: '/compose <task>' },
  { name: 'coordinator', description: 'Dispatch a worker through the coordinator', aliases: ['coord'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdCoordinator', usage: '/coordinator <task> [--write] [--agent <type>] [--arbitrate|--no-arbitrate]' },
  { name: 'agents', description: 'List available sub-agents', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdAgents' },
  { name: 'skill', description: 'List or run skills', aliases: ['skills'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdSkill', usage: '/skill [list|run <name> [args]]' },
  { name: 'actor', description: 'Manage background actors', aliases: ['actors'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdActor', usage: '/actor [list|status|get|cancel|spawn]' },
  { name: 'task', description: 'Manage session tasks', aliases: ['tasks'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdTask', usage: '/task [list|create|start|done|block|get]' },
  { name: 'note', description: 'Read or write session notes', aliases: ['notes'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdNote', usage: '/note [read|write] [text]' },
  { name: 'checkpoint', description: 'Save or load a session checkpoint', aliases: ['checkpoints'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdCheckpoint', usage: '/checkpoint [save|load]' },
  { name: 'workflow', description: 'Run or inspect background workflows', aliases: ['workflows'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdWorkflow', usage: '/workflow [run|status|wait|cancel]' },
  { name: 'lsp', description: 'Run code intelligence helpers', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdLsp', usage: '/lsp diagnostics <file>' },
  { name: 'watch', description: 'Inspect workspace file watcher activity', aliases: ['watcher'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdWatch', usage: '/watch [status|start|stop|changes]' },
  { name: 'voice', description: 'Transcribe an audio file into the prompt', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdVoice', usage: '/voice transcribe <audio-file> [--submit]' },
  { name: 'mcp', description: 'Inspect or connect MCP servers', category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdMcp', usage: '/mcp [status|tools|connect|disconnect]' },
  { name: 'plugin', description: 'Inspect plugin runtime and actions', aliases: ['plugins'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdPlugin', usage: '/plugin [status|actions|run]' },
  { name: 'worktree', description: 'Inspect managed worktrees', aliases: ['worktrees'], category: COMMAND_CATEGORIES.WORKFLOW, method: 'cmdWorktree', usage: '/worktree [list|get|session]' },

  { name: 'config', description: 'Show effective config', category: COMMAND_CATEGORIES.SETTINGS, method: 'cmdConfig' },
  { name: 'permissions', description: 'Inspect permission mode and rules', aliases: ['permission'], category: COMMAND_CATEGORIES.SETTINGS, method: 'cmdPermissions', usage: '/permissions [mode|list|add|set|delete]' },
  { name: 'theme', description: 'Show terminal theme mode', aliases: ['themes'], category: COMMAND_CATEGORIES.SETTINGS, method: 'cmdTheme', keybind: '<leader>t' },
  { name: 'vim', description: 'Show vim-mode availability', category: COMMAND_CATEGORIES.SETTINGS, method: 'cmdVim' },
]

export function normalizeCommandName(name) {
  return String(name || '').trim().replace(/^\/+/, '').toLowerCase()
}

export function commandDisplayName(command) {
  return '/' + command.name
}

export function createCommandIndex(commands = BUILTIN_COMMANDS) {
  const byName = new Map()
  const aliases = new Map()

  for (const command of commands) {
    const normalized = normalizeCommandName(command.name)
    const entry = { aliases: [], usage: '/' + normalized, ...command, name: normalized }
    byName.set(normalized, entry)
    for (const alias of entry.aliases || []) {
      aliases.set(normalizeCommandName(alias), normalized)
    }
  }

  return { byName, aliases }
}

export function resolveCommandName(name, index = createCommandIndex()) {
  const normalized = normalizeCommandName(name)
  if (index.byName.has(normalized)) return normalized
  return index.aliases.get(normalized) || null
}

export function listCommandsByCategory(commands = BUILTIN_COMMANDS) {
  const groups = new Map()
  for (const command of commands) {
    const category = command.category || 'Custom'
    if (!groups.has(category)) groups.set(category, [])
    groups.get(category).push(command)
  }
  return groups
}
