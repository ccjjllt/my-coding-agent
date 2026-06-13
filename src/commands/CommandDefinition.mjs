// ============================================================
// CommandDefinition ?命令定义?Schema
// 支持 Markdown frontmatter ?JSON 配置
// ============================================================

/**
 * 命令定义
 * @typedef {Object} CommandDef
 * @property {string} name - 命令名称
 * @property {string} template - 提示词模
   * @property {string} [description] - 命令描述
 * @property {string} [agent] - 执行代理
 * @property {string} [model] - 模型覆盖
 * @property {boolean} [subtask] - 是否作为子任务执
   * @property {string} [source] - 来源 (command/mcp/skill)
 * @property {string[]} [hints] - 参数提示
 */

/**
 * ?JSON 配置创建命令定义
 * @param {string} name - 命令名称
 * @param {object} config - 命令配置
 * @returns {CommandDef}
 */
export function fromJSON(name, config) {
  assertSafeExtensionName(name, 'Command name')
  if (!config || typeof config !== 'object') {
    throw new Error(`Invalid command config for "${name}"`)
  }

  const template = config.template
  if (!template) {
    throw new Error(`Command "${name}" requires a template`)
  }

  return {
    name,
    template,
    description: config.description || '',
    agent: config.agent,
    model: config.model,
    subtask: config.subtask,
    source: 'command',
    hints: extractHints(template),
  }
}

/**
 * ?Markdown 文件解析命令定义
 * @param {string} name - 命令名称（文件名
   * @param {string} content - Markdown 文件内容
 * @returns {CommandDef}
 */
export function fromMarkdown(name, content) {
  assertSafeExtensionName(name, 'Command name')
  const { frontmatter, body } = parseFrontmatter(content)

  if (!body.trim()) {
    throw new Error(`Command "${name}" has empty template`)
  }

  return {
    name,
    template: body.trim(),
    description: frontmatter.description || '',
    agent: frontmatter.agent,
    model: frontmatter.model,
    subtask: frontmatter.subtask,
    source: 'command',
    hints: extractHints(body),
  }
}

/**
 * 解析 Markdown frontmatter
 * @param {string} content - Markdown 内容
 * @returns {{ frontmatter: object, body: string }}
 */
export function parseFrontmatter(content) {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/)

  if (!match) {
    return { frontmatter: {}, body: content }
  }

  const yamlContent = match[1]
  const body = match[2]

  // 简单的 YAML 解析
  const frontmatter = {}
  for (const line of yamlContent.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const colonIdx = trimmed.indexOf(':')
    if (colonIdx === -1) continue

    const key = trimmed.slice(0, colonIdx).trim()
    let value = trimmed.slice(colonIdx + 1).trim()

    // 移除引号
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }

    // 解析布尔
    if (value === 'true') value = true
    else if (value === 'false') value = false

    frontmatter[key] = value
  }

  return { frontmatter, body }
}

/**
 * 提取模板中的参数提示
 * @param {string} template - 模板内容
 * @returns {string[]} 提示列表
 */
export function extractHints(template) {
  const hints = []

  // 检?$ARGUMENTS
  if (template.includes('$ARGUMENTS')) {
    hints.push('$ARGUMENTS')
  }

  // 检查位置参?$1, $2, ...
  const numbered = template.match(/\$\d+/g)
  if (numbered) {
    for (const match of [...new Set(numbered)].sort()) {
      if (!hints.includes(match)) {
        hints.push(match)
      }
    }
  }

  return hints
}

/**
 * 验证命令定义
 * @param {CommandDef} cmd - 命令定义
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateCommand(cmd) {
  const errors = []

  if (!cmd.name) {
    errors.push('Command must have a name')
  } else {
    try {
      assertSafeExtensionName(cmd.name, 'Command name')
    } catch (err) {
      errors.push(err.message)
    }
  }

  if (!cmd.template) {
    errors.push('Command must have a template')
  }

  if (cmd.agent && typeof cmd.agent !== 'string') {
    errors.push('Agent must be a string')
  }

  if (cmd.model && typeof cmd.model !== 'string') {
    errors.push('Model must be a string')
  }

  if (cmd.subtask !== undefined && typeof cmd.subtask !== 'boolean') {
    errors.push('Subtask must be a boolean')
  }

  return { valid: errors.length === 0, errors }
}
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'
