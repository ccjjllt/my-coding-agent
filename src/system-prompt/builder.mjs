// ============================================================
// System Prompt Builder 鈥?5 灞備紭鍏堢骇 + 闈欐€?鍔ㄦ€佸垎鍖?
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
// 浼樺厛绾ф灇涓撅紙鏁板瓧瓒婂ぇ浼樺厛绾ц秺浣庯級
// ============================================================
export const PRIORITY = {
  OVERRIDE: 0,    // 瑕嗙洊涓€鍒囷紙loop 妯″紡绛夛級
  COORDINATOR: 1, // 澶?Agent 鍗忚皟
  AGENT: 2,       // 瀛?Agent 涓撳睘鎸囦护
  CUSTOM: 3,      // 鐢ㄦ埛 --system-prompt 浼犲叆
  DEFAULT: 4,     // 鏍囧噯 prompt + Append 杩藉姞
}

// ============================================================
// 榛樿绯荤粺 Prompt (Layer 4)
// ============================================================

/**
 * 鏋勫缓榛樿绯荤粺鎻愮ず璇?
 * 鍖呭惈闈欐€侀儴鍒嗭紙琚紦瀛橈級+ 鍔ㄦ€侀儴鍒嗭紙姣忔涓嶅悓锛?
 */
export function buildDefaultPrompt(tools, options = {}) {
  const {
    cwd = process.cwd(),
    appendPrompt = '',
    gitStatus = null,
    projectInstructions = '',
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
    projectInstructions,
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
// Coordinator 绯荤粺 Prompt (Layer 1)
// ============================================================

export function buildCoordinatorPrompt(teamContext = '') {
  let prompt = COORDINATOR_SYSTEM_PROMPT_TEMPLATE
  if (teamContext) {
    prompt += `\n\n## Team Context\n${teamContext}`
  }
  return prompt
}

// ============================================================
// Agent 绯荤粺 Prompt (Layer 2)
// ============================================================

export function buildAgentPrompt(agentPrompt, tools, options = {}) {
  const { cwd = process.cwd() } = options

  const sections = []

  // Agent 妯℃澘 + 涓撳睘鎸囦护
  sections.push(AGENT_SYSTEM_PROMPT_TEMPLATE)
  if (agentPrompt) {
    sections.push(`## Your Specific Instructions\n${agentPrompt}`)
  }

  // Agent 鐨勫伐鍏峰垪琛?
  if (tools && tools.length) {
    const toolDesc = tools.map(t => `- **${t.name}**: ${t.description || ''}`).join('\n')
    sections.push(`## Available Tools\n${toolDesc}`)
  }

  // Agent 鐨勫伐浣滅洰褰?
  sections.push(`Working directory: ${cwd}`)
  sections.push(`Current date: ${new Date().toISOString().split('T')[0]}`)

  return sections.join('\n\n')
}

// ============================================================
// 鑷畾涔夌郴缁?Prompt (Layer 3)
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
// 瑕嗙洊绯荤粺 Prompt (Layer 0)
// ============================================================

export function buildOverridePrompt(overridePrompt) {
  return overridePrompt
}

// ============================================================
// 鏍稿績锛氭瀯寤烘湁鏁堢殑绯荤粺 Prompt (5 灞備紭鍏堢骇)
// ============================================================

/**
 * 鏋勫缓鏈€缁堢郴缁熸彁绀鸿瘝
 *
 * 浼樺厛绾э紙楂樷啋浣庯級锛?
 *   Layer 0: Override System Prompt锛坙oop 妯″紡绛夎鐩栦竴鍒囷級
 *   Layer 1: Coordinator System Prompt锛堝 Agent 鍗忚皟锛?
 *   Layer 2: Agent System Prompt锛堝瓙 Agent 涓撳睘鎸囦护锛?
 *   Layer 3: Custom System Prompt锛堢敤鎴烽€氳繃 --system-prompt 浼犲叆锛?
 *   Layer 4: Default System Prompt锛堟爣鍑?prompt + Append 杩藉姞锛?
 *
 * 楂樹紭鍏堢骇灞傝鐩栦綆浼樺厛绾у眰銆傞潪鏈€楂樺眰鐨勫唴瀹硅鎴柇骞堕檮鍔犮€?
 *
 * @param {object} params
 * @param {Array}  params.tools - 宸ュ叿鍒楄〃
 * @param {string} params.cwd - 宸ヤ綔鐩綍
 * @param {string} [params.overrideSystemPrompt] - Layer 0
 * @param {string} [params.coordinatorPrompt] - Layer 1
 * @param {string} [params.agentPrompt] - Layer 2
 * @param {string} [params.customSystemPrompt] - Layer 3
 * @param {string} [params.appendSystemPrompt] - Layer 4 杩藉姞
 * @returns {string} 鏈€缁堢郴缁熸彁绀鸿瘝
 */
export function buildEffectiveSystemPrompt({
  tools = [],
  cwd = process.cwd(),
  overrideSystemPrompt = '',
  coordinatorPrompt = '',
  agentPrompt = '',
  customSystemPrompt = '',
  appendSystemPrompt = '',
  // Layer 4 default-prompt 富选项：由 QueryEngine 一次性预算后透传，
  // 避免 builder 与 engine 各自读取一份（此前 engine 内联重写级联，
  // 导致 builder 测试覆盖不到生产路径）。
  gitStatus = null,
  projectInstructions = '',
  modelInfo = '',
  mcpServers = '',
  scratchpadDir = '',
  memoryContext = '',
  sessionContext = '',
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
  // 把富选项透传给 buildDefaultPrompt，让生产路径与 builder 走同一份逻辑。
  const defaultPrompt = buildDefaultPrompt(tools, {
    cwd,
    appendPrompt: appendSystemPrompt,
    gitStatus,
    projectInstructions,
    modelInfo,
    mcpServers,
    coordinatorPrompt: '',
    scratchpadDir,
    memoryContext,
    sessionContext,
  })

  if (customSystemPrompt) {
    return buildCustomPrompt(customSystemPrompt, '') + '\n\n---\n\n' + defaultPrompt
  }

  return defaultPrompt
}

// ============================================================
// Read Chovy project instructions.
// ============================================================

export async function readChovyProjectInstructions(cwd) {
  const paths = [
    join(cwd, 'AGENTS.md'),
    join(cwd, '.chovy', 'AGENTS.md'),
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
      throw new Error(`Failed to read project instructions from ${p}: ${err.message}`, { cause: err })
    }
  }
  return contents.join('\n\n')
}

// ============================================================
// 杈呭姪锛氳幏鍙?Git 鐘舵€?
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
// 杈呭姪锛氳幏鍙栨ā鍨嬩俊鎭?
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
