// ============================================================
// types.ts — Chovy TUI React 层的类型定义
//
// 定义 UI 状态机、消息模型、工具事件、对话框请求等。
// 与引擎层（QueryEngine.mjs）的事件结构对齐，但不依赖引擎源码。
// ============================================================

/** TUI 顶层状态机。 */
export type AppState =
  | 'idle'        // 等待输入
  | 'thinking'    // LLM 流式推理中
  | 'executing'   // 工具执行中
  | 'dialog'      // 模态对话框激活
  | 'cancelled'   // 用户中断（D3 修复：从 error 分离）

/** 消息角色。 */
export type MessageRole = 'user' | 'assistant' | 'system'

/**
 * 消息种类（kind）。对标 cc-haha 的 40+ 专用消息组件，按 kind 分发渲染。
 * 这是结构化消息的核心（阶段 4 展开）。
 */
export type MessageKind =
  | 'welcome'       // 欢迎语
  | 'streaming'     // 流式助手回复（未完成）
  | 'text'          // 普通文本
  | 'tool'          // 结构化工具结果（Bash/Grep/Read 框）
  | 'diff'          // 编辑类工具的彩色 diff
  | 'thinking'      // LLM 推理/思考块（D5 新增）
  | 'todo'          // TodoWrite 可视化（阶段 4）
  | 'plan'          // 计划审批（阶段 4）
  | 'context'       // 上下文压缩边界
  | 'abort'         // 中断（D3：cancelled 而非 error）
  | 'error'         // 错误
  | 'command'       // 命令输出
  | 'session'       // 会话相关
  | 'model'         // 模型相关
  | 'mode'          // 模式相关
  | 'settings'      // 设置
  | 'cost'          // 成本
  | 'memory'        // 记忆
  | 'worker'        // 多智能体 worker
  | 'workflow'      // 工作流
  | 'skill'         // 技能
  | 'mcp'           // MCP
  | 'git'           // git
  | 'history'       // 历史
  | 'status'        // 状态
  | 'tools'         // 工具列表
  | 'voice'         // 语音
  | 'watch'         // 文件监听
  | 'help'          // 帮助
  | 'note'          // 笔记
  | 'checkpoint'    // 检查点
  | 'task'          // 任务
  | 'lsp'           // LSP
  | 'worktree'      // 工作树
  | 'agents'        // 智能体列表
  | 'plugin'        // 插件
  | 'copy'          // 复制
  | 'compose'       // compose 流水线

/** 一条渲染消息。 */
export interface UIMessage {
  id: number
  role: MessageRole
  content: string
  kind: MessageKind
  model?: string | null
  tokens?: number | null
  timestamp: number
}

/** 工具执行事件（对标 chovy 旧 toolEvents）。 */
export interface ToolEvent {
  id: number
  name: string
  label: string
  status: 'running' | 'done' | 'failed' | 'denied'
  startedAt: number
  endedAt?: number
  durationMs?: number | null
  input: string
  rawInput?: string
  output: string
  rawOutput?: string
}

/** 上下文指标（对标 chovy metrics）。 */
export interface Metrics {
  tokens: number
  inputTokens: number
  outputTokens: number
  contextPercent: number
  costUSD: number
  toolsRunning: number
  toolsDone: number
  compactCount: number
  lastTool: string | null
  lastEvent: string
}

/** 运行时身份信息。 */
export interface RuntimeInfo {
  model: string
  providerName: string
  providerKey?: string
  mode: string
  permissionMode: string
  sessionId: string
  version: string
  cwd: string
}

/** 对话框请求（showDialog 的参数）。 */
export interface DialogRequest {
  id: number
  title: string
  message: string
  detail?: string
  options: string[]
  resolve: (result: string | null) => void
}

/** 补全建议（@文件 / 斜杠命令）。 */
export interface Suggestion {
  visible: boolean
  type: 'file' | 'command' | null
  items: SuggestionItem[]
  selectedIndex: number
  trigger: { start: number; end: number } | null
}

export interface SuggestionItem {
  name?: string
  displayPath?: string
  relativePath?: string
  description?: string
}

/** 通知/Toast（D4：接通未订阅的引擎事件）。 */
/** Optional right-sidebar/status panel data. */
export interface SidebarItem {
  label: string
  value: string
  tone?: 'text' | 'muted' | 'info' | 'success' | 'warning' | 'danger'
}

export interface SidebarSection {
  id: string
  title: string
  items: SidebarItem[]
}

/** Toast notification. */
export interface Toast {
  id: number
  message: string
  kind: 'info' | 'success' | 'warning' | 'danger'
  createdAt: number
}

/** 引擎事件（与 QueryEngine.mjs 的 yield 结构对齐）。 */
export type EngineEvent =
  | { type: 'user_message'; data: { text: string } }
  | { type: 'text_delta'; data: { text: string } }
  | { type: 'thinking_delta'; data: { text: string } }   // D5 新增
  | { type: 'tool_use_start'; data: { id?: string; name: string; input: unknown } }
  | { type: 'tools_start'; data: { count: number } }
  | { type: 'tool_result'; data: { id?: string; name: string; input: unknown; result: unknown } }
  | { type: 'token_estimate'; data: { tokens: number } }
  | { type: 'token_warning'; data: { percent: number; level: string } }
  | { type: 'usage'; data: { inputTokens?: number; outputTokens?: number; totalCostUSD?: number } }
  | { type: 'compact_start'; data: { reason: string } }
  | { type: 'compact_end'; data: { compactCount: number; freed: number } }
  | { type: 'compact_failed'; data: { reason: string } }
  | { type: 'goal_continue'; data: { reason: string } }
  | { type: 'turn_complete'; data: { reason: string } }
  | { type: 'context_blocked'; data: { message: string } }
  | { type: 'aborted'; data: { reason?: string } }
  | { type: 'max_turns_reached'; data: { maxTurns: number } }
  | { type: 'todo_update'; data: { todos: unknown[] } }  // D5/TodoWrite

/** 终端事件总线事件（D4：补齐未订阅事件）。 */
export interface BusEvent {
  type: string
  data: Record<string, unknown>
}
