import { readdir, readFile, stat } from 'fs/promises'
import { basename, extname, join } from 'path'
import { homedir } from 'os'
import { AgentMode } from './AgentRegistry.mjs'
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'

function isMissingPathError(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
}

export class AgentLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'mimocode')
    this.legacyGlobalDir = options.legacyGlobalDir || join(homedir(), '.config', 'cc')
  }

  async load(config) {
    const agents = []

    agents.push(...await this._loadFromDirectory(join(this.legacyGlobalDir, 'agents')))
    agents.push(...await this._loadFromDirectory(join(this.globalDir, 'agents')))
    agents.push(...await this._loadFromDirectory(join(this.cwd, '.cc', 'agents')))
    agents.push(...await this._loadFromDirectory(join(this.cwd, '.mimocode', 'agents')))
    agents.push(...await this._loadFromDirectory(join(this.cwd, 'agents')))

    if (config?.agent) {
      agents.push(...this._loadFromConfig(config.agent))
    }

    return agents
  }

  _loadFromConfig(agentConfig) {
    const agents = []

    for (const [name, config] of Object.entries(agentConfig)) {
      if (!config || typeof config !== 'object') {
        throw new Error(`Failed to load agent "${name}" from config: invalid agent config`)
      }
      if (config.disable) continue

      try {
        agents.push(fromJSON(name, config))
      } catch (err) {
        throw new Error(`Failed to load agent "${name}" from config: ${err.message}`)
      }
    }

    return agents
  }

  async _loadFromDirectory(dir) {
    try {
      const info = await stat(dir)
      if (!info.isDirectory()) throw new Error('not a directory')
    } catch (err) {
      if (isMissingPathError(err)) return []
      throw new Error(`Failed to inspect agent directory at ${dir}: ${err.message}`)
    }

    let files
    try {
      files = await readdir(dir)
    } catch (err) {
      throw new Error(`Failed to read agent directory at ${dir}: ${err.message}`)
    }

    const agents = []
    for (const file of files) {
      if (extname(file) !== '.md') continue
      const name = basename(file, '.md')
      const filepath = join(dir, file)

      try {
        const content = await readFile(filepath, 'utf-8')
        agents.push(fromMarkdown(name, content))
      } catch (err) {
        throw new Error(`Failed to load agent "${name}" from ${filepath}: ${err.message}`)
      }
    }

    return agents
  }
}

export function fromJSON(name, config) {
  assertSafeExtensionName(name, 'Agent name')
  if (!config || typeof config !== 'object') {
    throw new Error(`Invalid agent config for "${name}"`)
  }

  return {
    name,
    description: config.description || '',
    mode: config.mode || AgentMode.ALL,
    model: config.model,
    provider: config.provider,
    providerKey: config.providerKey || config.provider,
    apiKey: config.apiKey,
    baseURL: config.baseURL || config.baseUrl,
    temperature: config.temperature,
    topP: config.top_p,
    steps: config.steps,
    maxTurns: config.maxTurns || config.steps,
    prompt: config.prompt,
    tools: config.tools,
    permissionMode: config.permissionMode,
    permission: config.permission,
    color: config.color,
    hidden: config.hidden || false,
    disable: config.disable || false,
    source: 'config',
  }
}

export function fromMarkdown(name, content) {
  assertSafeExtensionName(name, 'Agent name')
  const { frontmatter, body } = parseFrontmatter(content)

  return {
    name,
    description: frontmatter.description || '',
    mode: frontmatter.mode || AgentMode.ALL,
    model: frontmatter.model,
    provider: frontmatter.provider,
    providerKey: frontmatter.providerKey || frontmatter.provider,
    apiKey: frontmatter.apiKey,
    baseURL: frontmatter.baseURL || frontmatter.baseUrl,
    temperature: frontmatter.temperature,
    topP: frontmatter.top_p,
    steps: frontmatter.steps,
    maxTurns: frontmatter.maxTurns || frontmatter.steps,
    prompt: body.trim() || undefined,
    tools: frontmatter.tools,
    permissionMode: frontmatter.permissionMode,
    permission: frontmatter.permission,
    color: frontmatter.color,
    hidden: frontmatter.hidden || false,
    disable: frontmatter.disable || false,
    source: 'markdown',
  }
}

function parseFrontmatter(content) {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/)
  if (!match) return { frontmatter: {}, body: content }

  const yamlContent = match[1]
  const body = match[2]
  const frontmatter = {}
  let currentKey = null
  let inNested = false
  let nestedObj = {}

  for (const line of yamlContent.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const topLevelMatch = trimmed.match(/^(\w+):\s*(.*)$/)
    if (topLevelMatch && !line.startsWith(' ') && !line.startsWith('\t')) {
      if (currentKey && inNested && Object.keys(nestedObj).length > 0) {
        frontmatter[currentKey] = nestedObj
        nestedObj = {}
        inNested = false
      }

      currentKey = topLevelMatch[1]
      let value = topLevelMatch[2].trim()
      if (value === '' || value === '|' || value === '>') {
        inNested = true
      } else {
        frontmatter[currentKey] = parseScalar(value)
        inNested = false
      }
      continue
    }

    if (inNested && currentKey) {
      const nestedMatch = trimmed.match(/^(\w+):\s*(.*)$/)
      if (nestedMatch) {
        nestedObj[nestedMatch[1]] = parseScalar(nestedMatch[2].trim())
      }
    }
  }

  if (currentKey && inNested && Object.keys(nestedObj).length > 0) {
    frontmatter[currentKey] = nestedObj
  }

  return { frontmatter, body }
}

function parseScalar(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  if (value === 'true') return true
  if (value === 'false') return false
  if (!Number.isNaN(Number(value)) && value !== '') return Number(value)
  return value
}
