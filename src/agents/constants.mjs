// ============================================================
// Agent 常量 — 工具名、禁止集、一次性 Agent 类型
// ============================================================

export const AGENT_TOOL_NAME = 'Agent'
export const LEGACY_AGENT_TOOL_NAME = 'Task'

// 所有 Agent 都禁止的工具（安全边界）
export const ALL_AGENT_DISALLOWED_TOOLS = [
  'TaskOutput',    // 不能查看其他 Agent 的输出
  'ExitPlanMode',  // 不能退出父 Agent 的 Plan 模式
  'EnterPlanMode', // 不能进入父 Agent 的 Plan 模式
  'Agent',         // 默认禁止套娃（非 ant 用户）
  'AskUserQuestion', // 子 Agent 不能直接问用户
  'TaskStop',      // 不能停止其他 Agent
]

// 自定义 Agent 额外禁止的工具
export const CUSTOM_AGENT_DISALLOWED_TOOLS = [
  'TaskCreate',
  'TaskGet',
  'TaskUpdate',
  'TaskList',
]

// 异步 Agent（后台运行）只允许的工具
export const ASYNC_AGENT_ALLOWED_TOOLS = [
  'Read',
  'FileRead',
  'Glob',
  'Grep',
  'WebSearch',
  'WebFetch',
  'TodoWrite',
  'Bash',
  'Edit',
  'FileEdit',
  'FileWrite',
  'NotebookEdit',
]

// 一次性 Agent — 父 Agent 不会继续对话，省 token
export const ONE_SHOT_BUILTIN_AGENT_TYPES = ['Explore', 'Plan']

// Agent 模型别名
export const MODEL_ALIASES = {
  sonnet: 'claude-sonnet-4-20250514',
  opus: 'claude-opus-4-20250514',
  haiku: 'claude-haiku-4-5-20251001',
}

// Agent 颜色（终端 UI）
export const AGENT_COLORS = {
  'general-purpose': 'cyan',
  'Explore': 'green',
  'Plan': 'yellow',
  'verification': 'red',
  'claude-code-guide': 'blue',
  'statusline-setup': 'magenta',
}
