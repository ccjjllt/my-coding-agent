// ============================================================
// 瀹搞儱鍙垮▔銊ュ斀娑擃厼绺?閳?閺夆€叉缂傛牞鐦?+ 瀹搞儱鍙垮Ч鐘侯棅闁?
// ============================================================

// 婵绮撻崣顖滄暏閻ㄥ嫬浼愰崗?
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
import { MemoryRecallTool } from './MemoryRecallTool.mjs'

// ================================================================
// Feature Flag 缁崵绮?
// ================================================================

/** 瀹歌尙鐓￠惃?feature flags */
export const FEATURE_FLAGS = {
  KAIROS: false,           // AI 娑撹濮╁銉ょ稊濡€崇础
  PROACTIVE: false,        // 娑撹濮╅幍褑顢戝Ο鈥崇础
  WEB_BROWSER_TOOL: false, // 缂冩垿銆夊ù蹇氼潔閸?
   WORKFLOW_SCRIPTS: false, // 閸欘垰顦查悽銊ヤ紣娴ｆ粍绁?
   COORDINATOR_MODE: false, // 婢?Agent 閸楀繗鐨熼崳?
   CONTEXT_COLLAPSE: false, // 娑撳﹣绗呴弬鍥ㄥ閸?
   REACTIVE_COMPACT: false, // 閸濆秴绨插蹇撳竾缂?
   VOICE_MODE: false,       // 鐠囶參鐓舵禍銈勭鞍
  AGENT_TRIGGERS: false,   // Agent 鐎规碍妞傜憴锕€褰?
}

/**
 * 濡偓閺?feature flag
 */
export function feature(flag) {
  return FEATURE_FLAGS[flag] || false
}

/**
 * 鐠佸墽鐤?feature flag
 */
export function setFeature(flag, value) {
  if (flag in FEATURE_FLAGS) {
    FEATURE_FLAGS[flag] = value
  }
}

// ================================================================
// 閺夆€叉缂傛牞鐦у銉ュ徔
// ================================================================

// Windows PowerShell
const PowerShellTool = process.platform === 'win32'
  ? (() => {
      try {
        // 閸斻劍鈧礁顕遍崗銉礉娑撳秵鏁幐浣规娑撳秵濮ら柨?
         return null // TODO: 鐎圭偟骞?PowerShellTool
      } catch { return null }
    })()
  : null

// ================================================================
// getAllTools 閳?閼惧嘲褰囬幍鈧張澶婂讲閻劌浼愰崗?
// ================================================================

export function getAllTools() {
  const tools = [
    // 閺傚洣娆㈤幙宥勭稊 (6)
    FileReadTool,
    FileWriteTool,
    FileEditTool,
    GlobTool,
    GrepTool,
    NotebookEditTool,
    // 娴狅絿鐖滈幍褑顢?(1-2)
    BashTool,
    ...(PowerShellTool ? [PowerShellTool] : []),
    // AI/Agent (3)
    AgentTool,
    ActorTool,
    WorkflowTool,
    // 娣団剝浼呴懢宄板絿 (3)
    WebFetchTool,
    WebSearchTool,
    LSPTool,
    // 閸忔湹绮?(4)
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
    ComposeTool,
    CoordinatorTool,
    MemoryRecallTool,
  ]

  return tools.filter(Boolean)
}

// ================================================================
// assembleToolPool 閳?瀹搞儱鍙垮Ч鐘侯棅闁?
//
// 濞翠胶鈻奸敍?
// 1. 閼惧嘲褰囬崺铏诡攨瀹搞儱鍙块崚妤勩€?
// 2. 婵″倹鐏?Agent 閹稿洤鐣炬禍?tools閿涘苯褰ф穱婵堟殌閹稿洤鐣鹃惃鍕紣閸?
// 3. 婵″倹鐏?Agent 閹稿洤鐣炬禍?disallowedTools閿涘瞼些闂勩倛绻栨禍娑樹紣閸?
// 4. 缁夊娅庣悮顐ｆ綀闂勬劘顫夐崚娆忓弿鐏炩偓閹锋帞绮烽惃鍕紣閸?
// 5. 婢跺嫮鎮婇弶鈥叉缂傛牞鐦у銉ュ徔
// ================================================================

export function assembleToolPool({
  baseTools = getAllTools(),
  allowedTools = null,       // 閻ц棄鎮曢崡鏇礄婵″倹鐏夐幐鍥х暰閿涘苯褰ф穱婵堟殌鏉╂瑤绨洪敍?
   disallowedTools = [],      // 姒涙垵鎮曢崡?
   permissionRules = null,    // 閺夊啴妾虹憴鍕灟
} = {}) {
  let pool = [...baseTools]

  // 1. 閻ц棄鎮曢崡鏇＄箖濠?
   if (allowedTools) {
    const allowed = new Set(allowedTools)
    pool = pool.filter(t => allowed.has(t.name))
  }

  // 2. 姒涙垵鎮曢崡鏇＄箖濠?
   if (disallowedTools.length > 0) {
    const denied = new Set(disallowedTools)
    pool = pool.filter(t => !denied.has(t.name))
  }

  // 3. 閺夊啴妾虹憴鍕灟鏉╁洦鎶?
   if (permissionRules) {
    const denied = new Set(Object.entries(permissionRules)
      .filter(([, v]) => v === 'deny')
      .map(([k]) => k))
    pool = pool.filter(t => !denied.has(t.name))
  }

  return pool
}
