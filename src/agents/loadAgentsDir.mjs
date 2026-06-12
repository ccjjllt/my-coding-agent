// ============================================================
// Agent 加载器 — 从 .claude/agents/ 读取自定义 Agent
// ============================================================

import { join } from 'path'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { getBuiltInAgents, getBuiltInAgent } from './builtInAgents.mjs'
import { customAgent } from './AgentDefinition.mjs'

/**
 * 解析 Markdown 文件中的 Agent 定义
 *
 * 格式：
 * ---
 * agentType: my-agent
 * whenToUse: When the user asks about X
 * model: haiku
 * disallowedTools: Agent, FileWrite
 * ---
 * System prompt content goes here...
 *
 * @param {string} content - 文件内容
 * @param {string} filename - 文件名
 * @returns {object|null}
 */
export function parseAgentFromMarkdown(content, filename) {
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!frontmatterMatch) return null

  const [, frontmatter, systemPrompt] = frontmatterMatch
  const meta = {}

  // 解析 YAML-like frontmatter
  for (const line of frontmatter.split('\n')) {
    const match = line.match(/^(\w+):\s*(.+)$/)
    if (match) {
      const [, key, value] = match
      // 处理数组值（如 disallowedTools: Agent, FileWrite）
      if (key === 'disallowedTools' || key === 'tools') {
        meta[key] = value.split(',').map(s => s.trim())
      } else if (key === 'maxTurns') {
        meta[key] = parseInt(value, 10)
      } else if (key === 'background' || key === 'omitClaudeMd') {
        meta[key] = value === 'true'
      } else {
        meta[key] = value
      }
    }
  }

  if (!meta.agentType) {
    // 从文件名推断
    meta.agentType = filename.replace(/\.md$/, '')
  }

  return customAgent({
    ...meta,
    providerKey: meta.providerKey || meta.provider,
    baseURL: meta.baseURL || meta.baseUrl,
    getSystemPrompt: () => systemPrompt.trim(),
    filename,
  }, 'userSettings')
}

/**
 * 从 .claude/agents/ 目录加载自定义 Agent
 * @param {string} cwd - 当前工作目录
 * @returns {object[]} 自定义 Agent 定义数组
 */
export function loadCustomAgents(cwd) {
  const agentsDir = join(cwd, '.claude', 'agents')

  if (!existsSync(agentsDir)) return []

  try {
    const files = readdirSync(agentsDir).filter(f => f.endsWith('.md'))
    const agents = []

    for (const file of files) {
      try {
        const content = readFileSync(join(agentsDir, file), 'utf-8')
        const agent = parseAgentFromMarkdown(content, file)
        if (agent) agents.push(agent)
      } catch (err) {
        console.error(`Failed to load agent from ${file}: ${err.message}`)
      }
    }

    return agents
  } catch {
    return []
  }
}

/**
 * 获取所有活跃的 Agent（内置 + 自定义）
 * 优先级：内置 < 自定义（后加载的覆盖先加载的，按 agentType 去重）
 * @param {string} cwd
 * @returns {object[]}
 */
export function getActiveAgents(cwd) {
  const builtIn = getBuiltInAgents()
  const custom = loadCustomAgents(cwd)

  // 按 agentType 合并，自定义覆盖内置
  const agentMap = new Map()

  for (const agent of builtIn) {
    agentMap.set(agent.agentType, agent)
  }

  for (const agent of custom) {
    agentMap.set(agent.agentType, agent)
  }

  return Array.from(agentMap.values())
}

/**
 * 根据 agentType 获取 Agent 定义
 * @param {string} agentType
 * @param {string} cwd
 * @returns {object|undefined}
 */
export function getAgentDefinition(agentType, cwd) {
  // 先查内置
  const builtIn = getBuiltInAgent(agentType)
  if (builtIn) return builtIn

  // 再查自定义
  const custom = loadCustomAgents(cwd || process.cwd())
  return custom.find(a => a.agentType === agentType)
}
