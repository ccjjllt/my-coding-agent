// ============================================================
// Agent 记忆系统 — 持久化 Agent 级别的记忆
// ============================================================

import { join } from 'path'
import { homedir } from 'os'
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'fs'

// 三个记忆范围
const MEMORY_SCOPES = {
  user: join(homedir(), '.my-coding-agent', 'agent-memory'),
  project: '.my-coding-agent',  // 相对于项目根目录
  local: join(homedir(), '.my-coding-agent', 'agent-memory-local'),
}

/**
 * 获取指定范围的记忆目录
 * @param {'user'|'project'|'local'} scope
 * @param {string} cwd - 当前工作目录
 * @returns {string}
 */
function getMemoryDir(scope, cwd) {
  if (scope === 'project') {
    return join(cwd, MEMORY_SCOPES.project, 'agent-memory')
  }
  return MEMORY_SCOPES[scope]
}

/**
 * 读取 Agent 记忆
 * @param {string} agentType - Agent 类型名
 * @param {'user'|'project'|'local'} scope
 * @param {string} cwd
 * @returns {string} 记忆内容
 */
export function loadAgentMemory(agentType, scope, cwd) {
  const dir = getMemoryDir(scope, cwd)
  const filePath = join(dir, `${agentType}.md`)

  if (!existsSync(filePath)) return ''

  try {
    return readFileSync(filePath, 'utf-8').trim()
  } catch {
    return ''
  }
}

/**
 * 保存 Agent 记忆
 * @param {string} agentType
 * @param {'user'|'project'|'local'} scope
 * @param {string} content
 * @param {string} cwd
 */
export function saveAgentMemory(agentType, scope, content, cwd) {
  const dir = getMemoryDir(scope, cwd)

  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${agentType}.md`), content, 'utf-8')
  } catch (err) {
    console.error(`Failed to save agent memory: ${err.message}`)
  }
}

/**
 * 列出所有有记忆的 Agent
 * @param {'user'|'project'|'local'} scope
 * @param {string} cwd
 * @returns {string[]} Agent 类型名数组
 */
export function listAgentMemories(scope, cwd) {
  const dir = getMemoryDir(scope, cwd)

  if (!existsSync(dir)) return []

  try {
    return readdirSync(dir)
      .filter(f => f.endsWith('.md'))
      .map(f => f.replace(/\.md$/, ''))
  } catch {
    return []
  }
}

/**
 * 删除 Agent 记忆
 * @param {string} agentType
 * @param {'user'|'project'|'local'} scope
 * @param {string} cwd
 */
export function deleteAgentMemory(agentType, scope, cwd) {
  const dir = getMemoryDir(scope, cwd)
  const filePath = join(dir, `${agentType}.md`)

  try {
    if (existsSync(filePath)) {
      const { unlinkSync } = require('fs')
      unlinkSync(filePath)
    }
  } catch (err) {
    console.error(`Failed to delete agent memory: ${err.message}`)
  }
}

/**
 * 加载 Agent 的所有范围记忆，注入系统提示词
 * @param {string} agentType
 * @param {string} cwd
 * @returns {string} 记忆提示词片段
 */
export function loadAgentMemoryPrompt(agentType, cwd) {
  const parts = []

  for (const scope of ['user', 'project', 'local']) {
    const memory = loadAgentMemory(agentType, scope, cwd)
    if (memory) {
      parts.push(`### ${scope} memory\n${memory}`)
    }
  }

  if (parts.length === 0) return ''

  return `
=== AGENT MEMORY ===
The following memories have been recorded for this agent type. Use them to improve your responses.

${parts.join('\n\n')}
`
}
