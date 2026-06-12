// ============================================================
// AgentLoader ?代理加载?// ?JSON 配置?Markdown 文件加载代理
// ============================================================

import { readdir, readFile, stat } from 'fs/promises'
import { join, extname, basename } from 'path'
import { homedir } from 'os'
import { AgentMode } from './AgentRegistry.mjs'

/**
 * 代理加载
   * - 加载 JSON 配置代理
 * - 加载 Markdown 文件代理
 * - 支持全局和项目级代理
 */
export class AgentLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'mimocode')
    this.legacyGlobalDir = options.legacyGlobalDir || join(homedir(), '.config', 'cc')
  }

  /**
   * 加载所有代
   * @param {object} [config] - 配置对象（包?agent 字段
   * @returns {Promise<Array>} 代理列表
   */
  async load(config) {
    const agents = []

    // 1. 加载全局 Markdown 代理
    agents.push(...await this._loadFromDirectory(join(this.legacyGlobalDir, 'agents')))
    agents.push(...await this._loadFromDirectory(join(this.globalDir, 'agents')))

    // 2. 加载项目 Markdown 代理
    agents.push(...await this._loadFromDirectory(join(this.cwd, '.cc', 'agents')))
    agents.push(...await this._loadFromDirectory(join(this.cwd, '.mimocode', 'agents')))
    agents.push(...await this._loadFromDirectory(join(this.cwd, 'agents')))

    // 3. 加载 JSON 配置代理
    if (config?.agent) {
      agents.push(...this._loadFromConfig(config.agent))
    }

    return agents
  }

  /**
   * 从配置加载代
   * @param {object} agentConfig - 代理配置对象
   * @returns {Array} 代理列表
   */
  _loadFromConfig(agentConfig) {
    const agents = []

    for (const [name, config] of Object.entries(agentConfig)) {
      if (!config || typeof config !== 'object') continue
      if (config.disable) continue

      try {
        const agent = fromJSON(name, config)
        agents.push(agent)
      } catch (err) {
        console.warn(`Failed to load agent "${name}": ${err.message}`)
      }
    }

    return agents
  }

  /**
   * 从目录加?Markdown 代理
   * @param {string} dir - 目录路径
   * @returns {Promise<Array>} 代理列表
   */
  async _loadFromDirectory(dir) {
    const agents = []

    try {
      await stat(dir)
    } catch {
      return agents
    }

    try {
      const files = await readdir(dir)
      for (const file of files) {
        if (extname(file) !== '.md') continue

        const name = basename(file, '.md')
        const filepath = join(dir, file)

        try {
          const content = await readFile(filepath, 'utf-8')
          const agent = fromMarkdown(name, content)
          agents.push(agent)
        } catch (err) {
          console.warn(`Failed to load agent "${name}" from ${filepath}: ${err.message}`)
        }
      }
    } catch (err) {
      console.warn(`Failed to read directory ${dir}: ${err.message}`)
    }

    return agents
  }
}

/**
 * ?JSON 配置创建代理定义
 * @param {string} name - 代理名称
 * @param {object} config - 代理配置
 * @returns {object}
 */
export function fromJSON(name, config) {
  if (!name) throw new Error('Agent must have a name')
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
    permission: config.permission,
    color: config.color,
    hidden: config.hidden || false,
    disable: config.disable || false,
    source: 'config',
  }
}

/**
 * ?Markdown 文件解析代理定义
 * @param {string} name - 代理名称（文件名
   * @param {string} content - Markdown 文件内容
 * @returns {object}
 */
export function fromMarkdown(name, content) {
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
    permission: frontmatter.permission,
    color: frontmatter.color,
    hidden: frontmatter.hidden || false,
    disable: frontmatter.disable || false,
    source: 'markdown',
  }
}

/**
 * 解析 Markdown frontmatter
 * @param {string} content - Markdown 内容
 * @returns {{ frontmatter: object, body: string }}
 */
function parseFrontmatter(content) {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/)

  if (!match) {
    return { frontmatter: {}, body: content }
  }

  const yamlContent = match[1]
  const body = match[2]

  // 简单的 YAML 解析
  const frontmatter = {}
  let currentKey = null
  let currentValue = null
  let inNested = false
  let nestedObj = {}

  for (const line of yamlContent.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    // 检查是否是新的顶级
    const topLevelMatch = trimmed.match(/^(\w+):\s*(.*)$/)
    if (topLevelMatch && !line.startsWith(' ') && !line.startsWith('\t')) {
      // 保存之前的嵌套对
      if (currentKey && inNested && Object.keys(nestedObj).length > 0) {
        frontmatter[currentKey] = nestedObj
        nestedObj = {}
        inNested = false
      }

      currentKey = topLevelMatch[1]
      let value = topLevelMatch[2].trim()

      if (value === '' || value === '|' || value === '>') {
        // 嵌套对象或多行
        inNested = true
        currentValue = null
      } else {
        // 移除引号
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1)
        }

        // 解析布尔
        if (value === 'true') value = true
        else if (value === 'false') value = false
        else if (!isNaN(value) && value !== '') value = Number(value)

        frontmatter[currentKey] = value
        currentValue = value
        inNested = false
      }
      continue
    }

    // 处理嵌套对象
    if (inNested && currentKey) {
      const nestedMatch = trimmed.match(/^(\w+):\s*(.*)$/)
      if (nestedMatch) {
        let value = nestedMatch[2].trim()
        if (value === 'true') value = true
        else if (value === 'false') value = false
        else if (!isNaN(value) && value !== '') value = Number(value)
        nestedObj[nestedMatch[1]] = value
      }
    }
  }

  // 保存最后的嵌套对象
  if (currentKey && inNested && Object.keys(nestedObj).length > 0) {
    frontmatter[currentKey] = nestedObj
  }

  return { frontmatter, body }
}
