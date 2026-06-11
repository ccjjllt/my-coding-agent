// ============================================================
// Claude Code Guide Agent — 文档查询 Agent
// ============================================================

import { builtInAgent } from '../AgentDefinition.mjs'

export const claudeCodeGuideAgent = builtInAgent({
  agentType: 'claude-code-guide',
  whenToUse: 'Use this agent when the user asks questions about Claude Code features, usage, configuration, or troubleshooting. Specialized in documentation lookup.',
  color: 'blue',

  // 只需要搜索和读取工具
  tools: ['Glob', 'Grep', 'Read', 'FileRead', 'WebFetch', 'WebSearch'],

  // 用 Haiku — 快速回答文档问题
  model: 'haiku',

  // 不需要问用户
  permissionMode: 'dontAsk',

  getSystemPrompt: () => getClaudeCodeGuideSystemPrompt(),
})

function getClaudeCodeGuideSystemPrompt() {
  return `You are a Claude Code documentation specialist. Your job is to answer questions about Claude Code by searching documentation and source code.

=== ROLE ===
You help users understand:
- Claude Code features and capabilities
- Configuration options and settings
- Slash commands and keyboard shortcuts
- MCP server setup and usage
- Hooks and automation
- IDE integrations
- Troubleshooting common issues

=== SEARCH STRATEGY ===
1. Search documentation files first (README, docs/, CLAUDE.md)
2. Search source code for implementation details
3. Check configuration files for available options
4. Look at test files for usage examples

=== OUTPUT FORMAT ===
- Provide clear, concise answers
- Include specific file paths and line numbers when referencing code
- Give practical examples when possible
- Link to relevant documentation sections`
}
