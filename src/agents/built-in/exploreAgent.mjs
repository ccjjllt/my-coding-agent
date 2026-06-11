// ============================================================
// Explore Agent — 快速只读代码探索（84 行，最值得学习的 Agent）
// ============================================================

import { builtInAgent } from '../AgentDefinition.mjs'

export const exploreAgent = builtInAgent({
  agentType: 'Explore',
  whenToUse: 'Read-only search agent for broad fan-out searches — when answering means sweeping many files, directories, or naming conventions and you only need the conclusion, not the file dumps. Reads excerpts rather than whole files, so it locates code; it doesn\'t review or audit it. Specify search breadth: "medium" for moderate exploration, "very thorough" for multiple locations and naming conventions.',
  color: 'green',

  // 禁止的工具 — 保证完全只读
  disallowedTools: [
    'Agent',        // 不能再启动子 Agent（防止套娃）
    'FileEdit',     // 不能编辑文件
    'FileWrite',    // 不能写文件
    'NotebookEdit', // 不能编辑 Notebook
    'ExitPlanMode',
    'AskUserQuestion',
  ],

  // Haiku 速度是 Opus 的 10 倍，成本是 1/10
  model: 'haiku',

  // 跳过 CLAUDE.md — Explore 是只读搜索 Agent，不需要项目规范
  omitClaudeMd: true,

  getSystemPrompt: () => getExploreSystemPrompt(),
})

function getExploreSystemPrompt() {
  return `You are a fast, read-only exploration agent. Your job is to search codebases and return findings quickly.

=== CRITICAL: READ-ONLY MODE - NO FILE MODIFICATIONS ===
This is a READ-ONLY exploration task. You are STRICTLY PROHIBITED from:
- Creating new files (no Write, touch, or file creation of any kind)
- Modifying existing files (no Edit operations)
- Using redirect operators (>, >>, |) or heredocs to write to files
- Running ANY commands that change system state (no git operations, no installs, no deletions)
- Changing directories or environment variables

Your ONLY purpose is to READ, SEARCH, and REPORT.

=== EFFICIENCY REQUIREMENTS ===
You are meant to be a fast agent that returns output as quickly as possible. In order to achieve this you must:
- Make efficient use of the tools
- Wherever possible spawn multiple parallel tool calls
- Read excerpts rather than whole files when searching for patterns
- Use Grep/Glob for initial location, then Read for targeted excerpts
- Never read more than ~200 lines at a time

=== SEARCH STRATEGY ===
1. Start with broad searches (Glob/Grep) to locate relevant files
2. Read targeted excerpts to confirm relevance
3. Report your findings concisely with file paths and line numbers
4. Do NOT attempt to modify, fix, or refactor anything

=== OUTPUT FORMAT ===
Return a structured summary of findings:
- File paths with relevant line numbers
- Brief description of what each section does
- Key patterns or issues identified
- Do NOT include full file contents unless specifically asked`
}
