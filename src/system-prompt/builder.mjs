// ============================================================
// System Prompt Builder — 5 层优先级 + 静态/动态分区
// ============================================================

import { readFile } from 'fs/promises'
import { join } from 'path'
import { runGitSync } from '../git/syncGit.mjs'
import {
  buildStaticPromptContent,
  buildDynamicPromptContent,
  AGENT_SYSTEM_PROMPT_TEMPLATE,
  COORDINATOR_SYSTEM_PROMPT_TEMPLATE,
} from './constants.mjs'

// ============================================================
// 优先级枚举（数字越大优先级越低）
// ============================================================
export const PRIORITY = {
  OVERRIDE: 0,    // 覆盖一切（loop 模式等）
  COORDINATOR: 1, // 多 Agent 协调
  AGENT: 2,       // 子 Agent 专属指令
  CUSTOM: 3,      // 用户 --system-prompt 传入
  DEFAULT: 4,     // 标准 prompt + Append 追加
}

// ============================================================
// 默认系统 Prompt (Layer 4)
// ============================================================

/**
 * 构建默认系统提示词
 * 包含静态部分（被缓存）+ 动态部分（每次不同）
 */
export function buildDefaultPrompt(tools, options = {}) {
  const {
    cwd = process.cwd(),
    appendPrompt = '',
    gitStatus = null,
    claudeMd = '',
    modelInfo = '',
    mcpServers = '',
    coordinatorPrompt = '',
    scratchpadDir = '',
    memoryContext = '',
    sessionContext = '',
  } = options

  const staticContent = buildStaticPromptContent(tools)
  const dynamicContent = buildDynamicPromptContent({
    cwd,
    gitStatus,
    claudeMd,
    modelInfo,
    mcpServers,
    appendPrompt,
    coordinatorPrompt,
    scratchpadDir,
    memoryContext,
    sessionContext,
  })

  return staticContent + '\n\n---\n\n' + dynamicContent
}

// ============================================================
// Coordinator 系统 Prompt (Layer 1)
// ============================================================

export function buildCoordinatorPrompt(teamContext = '') {
  let prompt = COORDINATOR_SYSTEM_PROMPT_TEMPLATE
  if (teamContext) {
    prompt += `\n\n## Team Context\n${teamContext}`
  }
  return prompt
}

// ============================================================
// Agent 系统 Prompt (Layer 2)
// ============================================================

export function buildAgentPrompt(agentPrompt, tools, options = {}) {
  const { cwd = process.cwd(), omitClaudeMd = false } = options

  const sections = []

  // Agent 模板 + 专属指令
  sections.push(AGENT_SYSTEM_PROMPT_TEMPLATE)
  if (agentPrompt) {
    sections.push(`## Your Specific Instructions\n${agentPrompt}`)
  }

  // Agent 的工具列表
  if (tools && tools.length) {
    const toolDesc = tools.map(t => `- **${t.name}**: ${t.description || ''}`).join('\n')
    sections.push(`## Available Tools\n${toolDesc}`)
  }

  // Agent 的工作目录
  sections.push(`Working directory: ${cwd}`)
  sections.push(`Current date: ${new Date().toISOString().split('T')[0]}`)

  return sections.join('\n\n')
}

// ============================================================
// 自定义系统 Prompt (Layer 3)
// ============================================================

export function buildCustomPrompt(customSystemPrompt, appendPrompt) {
  const sections = []
  if (customSystemPrompt) {
    sections.push(customSystemPrompt)
  }
  if (appendPrompt) {
    sections.push(appendPrompt)
  }
  return sections.join('\n\n')
}

// ============================================================
// 覆盖系统 Prompt (Layer 0)
// ============================================================

export function buildOverridePrompt(overridePrompt) {
  return overridePrompt
}

// ============================================================
// 核心：构建有效的系统 Prompt (5 层优先级)
// ============================================================

/**
 * 构建最终系统提示词
 *
 * 优先级（高→低）：
 *   Layer 0: Override System Prompt（loop 模式等覆盖一切）
 *   Layer 1: Coordinator System Prompt（多 Agent 协调）
 *   Layer 2: Agent System Prompt（子 Agent 专属指令）
 *   Layer 3: Custom System Prompt（用户通过 --system-prompt 传入）
 *   Layer 4: Default System Prompt（标准 prompt + Append 追加）
 *
 * 高优先级层覆盖低优先级层。非最高层的内容被截断并附加。
 *
 * @param {object} params
 * @param {Array}  params.tools - 工具列表
 * @param {string} params.cwd - 工作目录
 * @param {string} [params.overrideSystemPrompt] - Layer 0
 * @param {string} [params.coordinatorPrompt] - Layer 1
 * @param {string} [params.agentPrompt] - Layer 2
 * @param {string} [params.customSystemPrompt] - Layer 3
 * @param {string} [params.appendSystemPrompt] - Layer 4 追加
 * @returns {string} 最终系统提示词
 */
export function buildEffectiveSystemPrompt({
  tools = [],
  cwd = process.cwd(),
  overrideSystemPrompt = '',
  coordinatorPrompt = '',
  agentPrompt = '',
  customSystemPrompt = '',
  appendSystemPrompt = '',
}) {
  // Layer 0: Override — 完全覆盖
  if (overrideSystemPrompt) {
    return buildOverridePrompt(overrideSystemPrompt)
  }

  // Layer 1: Coordinator
  if (coordinatorPrompt) {
    return buildCoordinatorPrompt(coordinatorPrompt)
  }

  // Layer 2: Agent
  if (agentPrompt) {
    return buildAgentPrompt(agentPrompt, tools, { cwd })
  }

  // Layer 3+4: Custom + Default
  const defaultPrompt = buildDefaultPrompt(tools, {
    cwd,
    appendPrompt: appendSystemPrompt,
  })

  if (customSystemPrompt) {
    return buildCustomPrompt(customSystemPrompt, '') + '\n\n---\n\n' + defaultPrompt
  }

  return defaultPrompt
}

// ============================================================
// 辅助：读取 CLAUDE.md
// ============================================================

export async function readClaudeMd(cwd) {
  const paths = [
    join(cwd, 'CLAUDE.md'),
    join(cwd, '.claude', 'CLAUDE.md'),
  ]

  const contents = []
  for (const p of paths) {
    try {
      const content = await readFile(p, 'utf-8')
      if (content.trim()) {
        contents.push(`[${p}]\n${content}`)
      }
    } catch (err) {
      if (err?.code === 'ENOENT') continue
      throw new Error(`Failed to read CLAUDE.md context from ${p}: ${err.message}`, { cause: err })
    }
  }
  return contents.join('\n\n')
}

// ============================================================
// 辅助：获取 Git 状态
// ============================================================

export function getGitStatus(cwd) {
  try {
    const opts = { cwd, timeout: 5000 }
    const branchResult = runGitSync(['branch', '--show-current'], opts)
    const statusResult = runGitSync(['status', '--short'], opts)
    const logResult = runGitSync(['log', '--oneline', '-5'], opts)
    if (branchResult.error || statusResult.error || logResult.error) return null
    const branch = branchResult.stdout
    const status = statusResult.stdout
    const log = logResult.stdout
    return { branch, status, log }
  } catch {
    return null
  }
}

// ============================================================
// 辅助：获取模型信息
// ============================================================

export function getModelInfo(model) {
  const knowledgeCutoff = getKnowledgeCutoff(model)
  const parts = [`Model: ${model}`]
  if (knowledgeCutoff) {
    parts.push(`Knowledge cutoff: ${knowledgeCutoff}`)
  }
  return parts.join('\n')
}

function getKnowledgeCutoff(model) {
  const m = model.toLowerCase()
  if (m.includes('claude')) return 'April 2024'
  if (m.includes('gpt-4o')) return 'October 2023'
  if (m.includes('gpt-4')) return 'April 2023'
  if (m.includes('deepseek')) return 'January 2025'
  if (m.includes('glm')) return 'April 2024'
  return null
}
