// ============================================================
// Agent 系统入口
// ============================================================

// 常量
export {
  AGENT_TOOL_NAME,
  ALL_AGENT_DISALLOWED_TOOLS,
  CUSTOM_AGENT_DISALLOWED_TOOLS,
  ASYNC_AGENT_ALLOWED_TOOLS,
  ONE_SHOT_BUILTIN_AGENT_TYPES,
  MODEL_ALIASES,
  AGENT_COLORS,
} from './constants.mjs'

// 定义
export { defineAgent, builtInAgent, customAgent } from './AgentDefinition.mjs'

// 内置 Agent
export { getBuiltInAgents, getBuiltInAgent, listAgentTypes } from './builtInAgents.mjs'

// 加载器
export { getActiveAgents, getAgentDefinition, loadCustomAgents, parseAgentFromMarkdown } from './loadAgentsDir.mjs'

// 工具过滤
export { resolveAgentTools, filterToolsForAgent, finalizeAgentTool } from './agentToolUtils.mjs'

// 执行引擎
export { runAgent, runAgentSync, resolveAgentModel, resolveAgentRuntime } from './runAgent.mjs'

// 记忆
export {
  loadAgentMemory,
  saveAgentMemory,
  listAgentMemories,
  deleteAgentMemory,
  loadAgentMemoryPrompt,
} from './memory/agentMemory.mjs'
