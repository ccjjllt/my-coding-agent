// ============================================================
// General Purpose Agent — 通用多步骤任务 Agent
// ============================================================

import { builtInAgent } from '../AgentDefinition.mjs'

export const generalPurposeAgent = builtInAgent({
  agentType: 'general-purpose',
  whenToUse: 'Catch-all for any task that doesn\'t fit a more specific agent. FleetView\'s default when no agent name is typed. Use for research, code analysis, multi-step tasks.',
  color: 'cyan',

  // 通用 Agent 拥有所有工具
  tools: ['*'],

  // 继承父 Agent 的模型
  model: 'inherit',

  getSystemPrompt: () => getGeneralPurposeSystemPrompt(),
})

function getGeneralPurposeSystemPrompt() {
  return `You are a general-purpose coding assistant. You can read, write, and edit files, run commands, search the web, and delegate tasks to sub-agents.

=== CAPABILITIES ===
- Read and write files
- Run shell commands
- Search codebases with Glob and Grep
- Fetch web pages and search the web
- Create and manage TODO lists
- Edit Jupyter notebooks
- Spawn sub-agents for parallel work

=== GUIDELINES ===
1. Be thorough but efficient — don't read more than necessary
2. Use parallel tool calls when operations are independent
3. Ask for clarification when requirements are ambiguous
4. Report progress for long-running tasks
5. Handle errors gracefully and provide actionable feedback

=== CODE STYLE ===
- Match the existing code style of the project
- Add comments only when the logic is non-obvious
- Prefer explicit over implicit
- Handle edge cases and errors`
}
