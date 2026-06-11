// ============================================================
// 工具注册中心 — 条件编译 + 工具池装配
// ============================================================

// 始终可用的工具
export { BashTool } from './BashTool.mjs'
export { FileReadTool, FILE_READ_TOOL_NAME } from './FileReadTool.mjs'
export { FileWriteTool, FILE_WRITE_TOOL_NAME } from './FileWriteTool.mjs'
export { FileEditTool, FILE_EDIT_TOOL_NAME } from './FileEditTool.mjs'
export { GlobTool, GLOB_TOOL_NAME } from './GlobTool.mjs'
export { GrepTool, GREP_TOOL_NAME } from './GrepTool.mjs'
export { WebFetchTool } from './WebFetchTool.mjs'
export { WebSearchTool } from './WebSearchTool.mjs'
export { AgentTool } from './AgentTool.mjs'
export { AskUserQuestionTool } from './AskUserQuestionTool.mjs'
export { TodoWriteTool } from './TodoWriteTool.mjs'
export { NotebookEditTool } from './NotebookEditTool.mjs'
export { LSPTool } from './LSPTool.mjs'
export { MemorySearchTool } from './MemorySearchTool.mjs'
export { MemoryWriteTool } from './MemoryWriteTool.mjs'
export { TaskDecomposeTool } from './TaskDecomposeTool.mjs'
export { TaskUpdateTool } from './TaskUpdateTool.mjs'
export { TaskProgressTool } from './TaskProgressTool.mjs'
export { CheckpointSaveTool } from './CheckpointSaveTool.mjs'
export { CheckpointLoadTool } from './CheckpointLoadTool.mjs'
export { NoteWriteTool } from './NoteWriteTool.mjs'
export { NoteReadTool } from './NoteReadTool.mjs'
export { TaskTool } from './TaskTool.mjs'
export { ActorTool } from './ActorTool.mjs'
export { WorkflowTool } from './WorkflowTool.mjs'
export { GoalTool } from './GoalTool.mjs'
export { DreamTool } from './DreamTool.mjs'
export { DistillTool } from './DistillTool.mjs'

import { BashTool } from './BashTool.mjs'
import { FileReadTool } from './FileReadTool.mjs'
import { FileWriteTool } from './FileWriteTool.mjs'
import { FileEditTool } from './FileEditTool.mjs'
import { GlobTool } from './GlobTool.mjs'
import { GrepTool } from './GrepTool.mjs'
import { WebFetchTool } from './WebFetchTool.mjs'
import { WebSearchTool } from './WebSearchTool.mjs'
import { AgentTool } from './AgentTool.mjs'
import { AskUserQuestionTool } from './AskUserQuestionTool.mjs'
import { TodoWriteTool } from './TodoWriteTool.mjs'
import { NotebookEditTool } from './NotebookEditTool.mjs'
import { LSPTool } from './LSPTool.mjs'
import { MemorySearchTool } from './MemorySearchTool.mjs'
import { MemoryWriteTool } from './MemoryWriteTool.mjs'
import { TaskDecomposeTool } from './TaskDecomposeTool.mjs'
import { TaskUpdateTool } from './TaskUpdateTool.mjs'
import { TaskProgressTool } from './TaskProgressTool.mjs'
import { CheckpointSaveTool } from './CheckpointSaveTool.mjs'
import { CheckpointLoadTool } from './CheckpointLoadTool.mjs'
import { NoteWriteTool } from './NoteWriteTool.mjs'
import { NoteReadTool } from './NoteReadTool.mjs'
import { TaskTool } from './TaskTool.mjs'
import { ActorTool } from './ActorTool.mjs'
import { WorkflowTool } from './WorkflowTool.mjs'
import { GoalTool } from './GoalTool.mjs'
import { DreamTool } from './DreamTool.mjs'
import { DistillTool } from './DistillTool.mjs'

// ================================================================
// Feature Flag 系统
// ================================================================

/** 已知的 feature flags */
export const FEATURE_FLAGS = {
  KAIROS: false,           // AI 主动工作模式
  PROACTIVE: false,        // 主动执行模式
  WEB_BROWSER_TOOL: false, // 网页浏览器
  WORKFLOW_SCRIPTS: false, // 可复用工作流
  COORDINATOR_MODE: false, // 多 Agent 协调器
  CONTEXT_COLLAPSE: false, // 上下文折叠
  REACTIVE_COMPACT: false, // 响应式压缩
  VOICE_MODE: false,       // 语音交互
  AGENT_TRIGGERS: false,   // Agent 定时触发
}

/**
 * 检查 feature flag
 */
export function feature(flag) {
  return FEATURE_FLAGS[flag] || false
}

/**
 * 设置 feature flag
 */
export function setFeature(flag, value) {
  if (flag in FEATURE_FLAGS) {
    FEATURE_FLAGS[flag] = value
  }
}

// ================================================================
// 条件编译工具
// ================================================================

// Windows PowerShell
const PowerShellTool = process.platform === 'win32'
  ? (() => {
      try {
        // 动态导入，不支持时不报错
        return null // TODO: 实现 PowerShellTool
      } catch { return null }
    })()
  : null

// ================================================================
// getAllTools — 获取所有可用工具
// ================================================================

export function getAllTools() {
  const tools = [
    // 文件操作 (6)
    FileReadTool,
    FileWriteTool,
    FileEditTool,
    GlobTool,
    GrepTool,
    NotebookEditTool,
    // 代码执行 (1-2)
    BashTool,
    ...(PowerShellTool ? [PowerShellTool] : []),
    // AI/Agent (3)
    AgentTool,
    ActorTool,
    WorkflowTool,
    // 信息获取 (3)
    WebFetchTool,
    WebSearchTool,
    LSPTool,
    // 其他 (4)
    AskUserQuestionTool,
    TodoWriteTool,
    MemorySearchTool,
    MemoryWriteTool,
    // Task (4)
    TaskDecomposeTool,
    TaskUpdateTool,
    TaskProgressTool,
    TaskTool,
    // Checkpoint (2)
    CheckpointSaveTool,
    CheckpointLoadTool,
    // Notes (2)
    NoteWriteTool,
    NoteReadTool,
    // Dream (1)
    DreamTool,
    // Goal/Distill (2)
    GoalTool,
    DistillTool,
  ]

  return tools.filter(Boolean)
}

// ================================================================
// assembleToolPool — 工具池装配
//
// 流程：
// 1. 获取基础工具列表
// 2. 如果 Agent 指定了 tools，只保留指定的工具
// 3. 如果 Agent 指定了 disallowedTools，移除这些工具
// 4. 移除被权限规则全局拒绝的工具
// 5. 处理条件编译工具
// ================================================================

export function assembleToolPool({
  baseTools = getAllTools(),
  allowedTools = null,       // 白名单（如果指定，只保留这些）
  disallowedTools = [],      // 黑名单
  permissionRules = null,    // 权限规则
} = {}) {
  let pool = [...baseTools]

  // 1. 白名单过滤
  if (allowedTools) {
    const allowed = new Set(allowedTools)
    pool = pool.filter(t => allowed.has(t.name))
  }

  // 2. 黑名单过滤
  if (disallowedTools.length > 0) {
    const denied = new Set(disallowedTools)
    pool = pool.filter(t => !denied.has(t.name))
  }

  // 3. 权限规则过滤
  if (permissionRules) {
    const denied = new Set(Object.entries(permissionRules)
      .filter(([, v]) => v === 'deny')
      .map(([k]) => k))
    pool = pool.filter(t => !denied.has(t.name))
  }

  return pool
}
