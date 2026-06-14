// Chovy tool exports and mode-aware tool pool assembly.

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
export { ComposeTool } from './ComposeTool.mjs'
export { CoordinatorTool } from './CoordinatorTool.mjs'
export { MemoryRecallTool } from './MemoryRecallTool.mjs'
export { PatternRecallTool } from './PatternRecallTool.mjs'
export { SkillTool } from '../skills/SkillRegistry.mjs'

export {
  ToolGroups,
  TOOL_ALIASES,
  getToolGroups,
  normalizeToolNames,
  normalizePermissionRules,
  toolMatchesSelector,
  selectTools,
  removeTools,
} from './ToolCatalog.mjs'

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
import { ComposeTool } from './ComposeTool.mjs'
import { CoordinatorTool } from './CoordinatorTool.mjs'
import { ConfigTool } from './ConfigTool.mjs'
import { MemoryRecallTool } from './MemoryRecallTool.mjs'
import { PatternRecallTool } from './PatternRecallTool.mjs'
import { SkillTool } from '../skills/SkillRegistry.mjs'
import { assembleToolPool as assembleGivenToolPool } from './ToolPool.mjs'

// E3：FEATURE_FLAGS 此前有 9 个全 false 且零消费的标志（KAIROS/PROACTIVE/...），
// 纯休眠脚手架。已清理为空对象，保留 feature()/setFeature() 作为未来特性开关的钩子。
// 当某特性真正落地时，在此添加标志并在消费点用 feature('FLAG') 查询。
export const FEATURE_FLAGS = {}

export function feature(flag) {
  return FEATURE_FLAGS[flag] || false
}

export function setFeature(flag, value) {
  if (flag in FEATURE_FLAGS) FEATURE_FLAGS[flag] = value
}

const PowerShellTool = null

export function getAllTools() {
  return [
    FileReadTool,
    FileWriteTool,
    FileEditTool,
    GlobTool,
    GrepTool,
    NotebookEditTool,
    BashTool,
    ...(PowerShellTool ? [PowerShellTool] : []),
    AgentTool,
    ActorTool,
    WorkflowTool,
    WebFetchTool,
    WebSearchTool,
    LSPTool,
    AskUserQuestionTool,
    TodoWriteTool,
    MemorySearchTool,
    MemoryWriteTool,
    TaskDecomposeTool,
    TaskUpdateTool,
    TaskProgressTool,
    TaskTool,
    CheckpointSaveTool,
    CheckpointLoadTool,
    NoteWriteTool,
    NoteReadTool,
    DreamTool,
    GoalTool,
    DistillTool,
    ComposeTool,
    CoordinatorTool,
    ConfigTool,
    MemoryRecallTool,
    PatternRecallTool,
    SkillTool,
  ].filter(Boolean)
}

export function assembleToolPool(options = {}) {
  return assembleGivenToolPool({
    baseTools: options.baseTools || getAllTools(),
    mode: options.mode,
    allowedTools: options.allowedTools,
    disallowedTools: options.disallowedTools,
    permissionRules: options.permissionRules,
  })
}
