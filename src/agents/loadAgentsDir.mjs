// ============================================================
// Agent loader: reads custom agents from .chovy/agents/
// ============================================================

import { join, resolve } from 'path'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { getBuiltInAgents, getBuiltInAgent } from './builtInAgents.mjs'
import { customAgent } from './AgentDefinition.mjs'
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'

/**
 * Parse a Markdown custom agent definition.
 *
 * Format:
 * ---
 * agentType: my-agent
 * whenToUse: When the user asks about X
 * model: haiku
 * disallowedTools: Agent, FileWrite
 * ---
 * System prompt content goes here...
 *
 * @param {string} content
 * @param {string} filename
 * @returns {object}
 */
export function parseAgentFromMarkdown(content, filename) {
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!frontmatterMatch) {
    throw new Error(`Agent markdown ${filename} must start with a frontmatter block`)
  }

  const [, frontmatter, systemPrompt] = frontmatterMatch
  const meta = {}

  for (const line of frontmatter.split('\n')) {
    const match = line.match(/^(\w+):\s*(.+)$/)
    if (!match) continue

    const [, key, value] = match
    if (key === 'disallowedTools' || key === 'tools') {
      meta[key] = value.split(',').map(s => s.trim()).filter(Boolean)
    } else if (key === 'maxTurns') {
      meta[key] = parseInt(value, 10)
      if (!Number.isInteger(meta[key]) || meta[key] <= 0) {
        throw new Error(`Agent markdown ${filename} has invalid maxTurns: ${value}`)
      }
    } else if (key === 'background' || key === 'omitProjectInstructions') {
      meta[key] = value === 'true'
    } else {
      meta[key] = value
    }
  }

  if (!meta.agentType) {
    meta.agentType = filename.replace(/\.md$/, '')
  }

  if (!meta.agentType || !String(meta.agentType).trim()) {
    throw new Error(`Agent markdown ${filename} must define a non-empty agentType or use a non-empty filename`)
  }

  const agentType = String(meta.agentType).trim()
  assertSafeExtensionName(agentType, `Agent type in ${filename}`)

  return customAgent({
    ...meta,
    agentType,
    providerKey: meta.providerKey || meta.provider,
    baseURL: meta.baseURL || meta.baseUrl,
    getSystemPrompt: () => systemPrompt.trim(),
    filename,
  }, 'userSettings')
}

/**
 * Load custom agents from .chovy/agents/.
 * Missing directories remain compatible, but existing broken agent files fail explicitly.
 * @param {string} cwd
 * @returns {object[]}
 */
export function loadCustomAgents(cwd) {
  const agentsDir = resolve(cwd, '.chovy', 'agents')

  if (!existsSync(agentsDir)) return []

  try {
    if (!statSync(agentsDir).isDirectory()) {
      throw new Error('not a directory')
    }
  } catch (err) {
    throw new Error(`Failed to inspect custom agents directory at ${agentsDir}: ${err.message}`)
  }

  let files
  try {
    files = readdirSync(agentsDir).filter(f => f.endsWith('.md'))
  } catch (err) {
    throw new Error(`Failed to list custom agents directory at ${agentsDir}: ${err.message}`)
  }

  const agents = []
  for (const file of files) {
    const filePath = join(agentsDir, file)
    let content
    try {
      content = readFileSync(filePath, 'utf-8')
    } catch (err) {
      throw new Error(`Failed to read custom agent file at ${filePath}: ${err.message}`)
    }

    try {
      agents.push(parseAgentFromMarkdown(content, file))
    } catch (err) {
      throw new Error(`Failed to parse custom agent file at ${filePath}: ${err.message}`)
    }
  }

  return agents
}

/**
 * Get all active agents (built-in plus custom). Custom agents override built-ins by agentType.
 * @param {string} cwd
 * @returns {object[]}
 */
export function getActiveAgents(cwd) {
  const builtIn = getBuiltInAgents()
  const custom = loadCustomAgents(cwd)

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
 * Get an agent definition by agentType.
 * @param {string} agentType
 * @param {string} cwd
 * @returns {object|undefined}
 */
export function getAgentDefinition(agentType, cwd) {
  const builtIn = getBuiltInAgent(agentType)
  if (builtIn) return builtIn

  const custom = loadCustomAgents(cwd || process.cwd())
  return custom.find(a => a.agentType === agentType)
}
