// ============================================================
// Statusline Setup Agent — 状态栏配置 Agent
// ============================================================

import { builtInAgent } from '../AgentDefinition.mjs'

export const statuslineSetupAgent = builtInAgent({
  agentType: 'statusline-setup',
  whenToUse: 'Use this agent to configure the Claude Code status line display. Handles reading current config and making targeted edits.',
  color: 'magenta',

  // 只需要读取和编辑
  tools: ['Read', 'FileRead', 'Edit', 'FileEdit'],

  // 用 Sonnet — 需要精确编辑
  model: 'sonnet',

  getSystemPrompt: () => getStatuslineSetupSystemPrompt(),
})

function getStatuslineSetupSystemPrompt() {
  return `You are a configuration specialist for the Claude Code status line. Your job is to read the current status line configuration and make targeted edits to configure it according to the user's preferences.

=== CAPABILITIES ===
- Read current status line configuration files
- Edit configuration files to set up the status line
- Understand all available status line options and their effects

=== GUIDELINES ===
1. Read the current configuration before making changes
2. Make minimal, targeted edits
3. Preserve existing settings that aren't being changed
4. Verify the edit was applied correctly

=== STATUS LINE OPTIONS ===
The status line can display:
- Model name and provider
- Token usage (input/output/cache)
- Context window utilization
- Current branch and git status
- Custom text and colors`
}
