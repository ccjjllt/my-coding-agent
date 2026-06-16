// ============================================================
// 内置代理定义
// Build, Plan, General, Explore, Compaction, Title, Summary
//
// 历史并存模块：仅被 src/agents/agent-index.mjs 与对应自测使用，
// 未被任何产品运行时（SpawnManager / Coordinator / ComposeTool / 
// runAgent / agents/index.mjs）引用。当前运行时使用的是
// src/agents/builtInAgents.mjs（大写 I）。
//
// 不要在新代码中 import 本文件；新增内置 Agent 请改 builtInAgents.mjs。
// ============================================================

import { AgentMode } from './AgentRegistry.mjs'

/**
 * Build 代理 ?默认主代
   * 启用所有工具，用于通用开发工? */
export const buildAgent = {
  name: 'build',
  description: 'Default agent with full tool access for development work',
  mode: AgentMode.PRIMARY,
  color: '#fb8147',
  source: 'builtin',
  tools: {}, // 所有工具启?
  permission: {
    question: 'allow',
    plan_enter: 'allow',
  },
}

/**
 * Plan 代理 ?规划分析代理
 * 只读模式，禁止修改文? */
export const planAgent = {
  name: 'plan',
  description: 'Restricted agent for planning and analysis without code changes',
  mode: AgentMode.PRIMARY,
  color: '#c7e2a8',
  source: 'builtin',
  tools: {
    FileWrite: false,
    FileEdit: false,
    NotebookEdit: false,
    Bash: false,
  },
  permission: {
    question: 'allow',
    plan_exit: 'allow',
  },
}

/**
 * General 代理 ?通用子代
   * 用于研究复杂问题和执行多步骤任务
 */
export const generalAgent = {
  name: 'general',
  description: 'General-purpose agent for researching complex questions and executing multi-step tasks',
  mode: AgentMode.SUBAGENT,
  color: '#aac4e1',
  source: 'builtin',
  permission: {
    change_directory: 'deny',
  },
}

/**
 * Explore 代理 ?探索子代
   * 只读代理，用于代码库探索
 */
export const exploreAgent = {
  name: 'explore',
  description: 'Fast agent specialized for exploring codebases and searching code',
  mode: AgentMode.SUBAGENT,
  color: '#f5c9b0',
  source: 'builtin',
  tools: {
    Grep: true,
    Glob: true,
    Bash: true,
    WebFetch: true,
    WebSearch: true,
    FileRead: true,
    FileWrite: false,
    FileEdit: false,
  },
  prompt: `You are an explore agent specialized for codebase exploration.
Use read-only tools to find files, search code, and answer questions.
Never modify files.`,
}

/**
 * Compaction 代理 ?上下文压缩代
   * 隐藏的系统代理，将长上下文压缩为摘要
 */
export const compactionAgent = {
  name: 'compaction',
  description: 'Hidden system agent for compressing long context into summaries',
  mode: AgentMode.PRIMARY,
  hidden: true,
  source: 'builtin',
  tools: {}, // 禁用所有工?
  prompt: `You are a compaction agent. Your task is to summarize the conversation history.
Create a concise summary that captures:
- What the user is trying to accomplish
- Key decisions and discoveries
- Work completed and remaining
- Relevant files and code`,
}

/**
 * Title 代理 ?标题生成代理
 * 隐藏的系统代理，用于生成会话标题
 */
export const titleAgent = {
  name: 'title',
  description: 'Hidden system agent for generating short session titles',
  mode: AgentMode.PRIMARY,
  hidden: true,
  source: 'builtin',
  temperature: 0.5,
  tools: {}, // 禁用所有工?
  prompt: `Generate a short, descriptive title (3-5 words) for this conversation.
Focus on the main topic or task being discussed.
Return ONLY the title, no explanation.`,
}

/**
 * Summary 代理 ?摘要生成代理
 * 隐藏的系统代理，用于创建会话摘要
 */
export const summaryAgent = {
  name: 'summary',
  description: 'Hidden system agent for creating session summaries',
  mode: AgentMode.PRIMARY,
  hidden: true,
  source: 'builtin',
  tools: {}, // 禁用所有工?
  prompt: `Create a comprehensive summary of this conversation.
Include:
- Main goals and objectives
- Key decisions made
- Work completed
- Files modified
- Next steps`,
}

/**
 * 获取所有内置代
   * @returns {Array} 代理列表
 */
export function getBuiltinAgents() {
  return [
    buildAgent,
    planAgent,
    generalAgent,
    exploreAgent,
    compactionAgent,
    titleAgent,
    summaryAgent,
  ]
}

/**
 * 获取可见的内置代
   * @returns {Array} 代理列表
 */
export function getVisibleBuiltinAgents() {
  return getBuiltinAgents().filter(a => !a.hidden)
}

/**
 * 获取主代
   * @returns {Array} 代理列表
 */
export function getPrimaryAgents() {
  return getBuiltinAgents().filter(a =>
    a.mode === AgentMode.PRIMARY && !a.hidden
  )
}

/**
 * 获取子代
   * @returns {Array} 代理列表
 */
export function getSubagentAgents() {
  return getBuiltinAgents().filter(a => a.mode === AgentMode.SUBAGENT)
}
