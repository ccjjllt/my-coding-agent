// ============================================================
// 钩子事件类型 — 8 种核心钩子事件
// ============================================================

/**
 * 钩子事件列表
 */
export const HOOK_EVENTS = [
  'PreToolUse',           // 工具执行前
  'PostToolUse',          // 工具执行后
  'PostToolUseFailure',   // 工具失败后
  'PermissionRequest',    // 权限请求时
  'PermissionDenied',     // 自动拒绝后
  'Notification',         // 通知发送时
  'UserPromptSubmit',     // 用户输入时
  'SessionStart',         // 会话开始
  'SessionEnd',           // 会话结束
  'Stop',                 // Agent 结束响应前
  'StopFailure',          // API 错误导致结束
  'SubagentStart',        // 子 Agent 启动
  'SubagentStop',         // 子 Agent 结束
  'PreCompact',           // 压缩前
  'PostCompact',          // 压缩后
]

/**
 * 事件描述
 */
export const EVENT_DESCRIPTIONS = {
  PreToolUse: '工具执行前 — 可拦截、修改输入',
  PostToolUse: '工具执行后 — 可处理输出',
  PostToolUseFailure: '工具失败后 — 可处理错误',
  PermissionRequest: '权限请求时 — 可程序化批准/拒绝',
  PermissionDenied: '自动拒绝后 — 可记录或重试',
  Notification: '通知发送时 — 可自定义通知',
  UserPromptSubmit: '用户输入时 — 可注入上下文',
  SessionStart: '会话开始 — 可初始化状态',
  SessionEnd: '会话结束 — 可清理资源',
  Stop: 'Agent 结束前 — 可追加内容',
  StopFailure: 'API 错误 — 可处理错误',
  SubagentStart: '子 Agent 启动 — 可注入配置',
  SubagentStop: '子 Agent 结束 — 可收集结果',
  PreCompact: '压缩前 — 可保存状态',
  PostCompact: '压缩后 — 可恢复状态',
}

/**
 * 事件匹配查询字段
 */
export const EVENT_MATCH_QUERY = {
  PreToolUse: 'tool_name',
  PostToolUse: 'tool_name',
  PostToolUseFailure: 'tool_name',
  PermissionRequest: 'tool_name',
  PermissionDenied: 'tool_name',
  Notification: 'source',
  UserPromptSubmit: 'source',
  SessionStart: 'source',
  SessionEnd: 'source',
  Stop: 'source',
  StopFailure: 'source',
  SubagentStart: 'agent_type',
  SubagentStop: 'agent_type',
  PreCompact: 'source',
  PostCompact: 'source',
}
