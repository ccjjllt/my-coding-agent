import { existsSync, readFileSync, readdirSync, unlinkSync } from 'fs'
import { isAbsolute, join, relative, resolve } from 'path'
import { homedir } from 'os'
import { atomicWriteFileSync } from '../../memory/atomicWrite.mjs'

const MEMORY_SCOPES = {
  user: join(homedir(), '.chovy-code', 'agent-memory'),
  project: '.chovy-code',
  local: join(homedir(), '.chovy-code', 'agent-memory-local'),
}

function getMemoryDir(scope, cwd) {
  assertSafeScope(scope)
  if (scope === 'project') {
    return join(cwd, MEMORY_SCOPES.project, 'agent-memory')
  }
  return MEMORY_SCOPES[scope]
}

function memoryPath(agentType, scope, cwd) {
  assertSafeAgentType(agentType)
  const dir = getMemoryDir(scope, cwd)
  const target = resolve(dir, `${agentType}.md`)
  const rel = relative(resolve(dir), target)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Agent memory path escapes memory directory: ${agentType}`)
  }
  return target
}

function assertSafeScope(scope) {
  if (!Object.prototype.hasOwnProperty.call(MEMORY_SCOPES, scope)) {
    throw new Error(`Invalid agent memory scope: ${scope}`)
  }
}

function assertSafeAgentType(agentType) {
  if (typeof agentType !== 'string' || agentType.trim() === '') {
    throw new Error('Agent type must be a non-empty string')
  }
  if (agentType === '.' || agentType === '..' || !/^[A-Za-z0-9_.-]+$/.test(agentType)) {
    throw new Error(`Agent type contains unsafe characters: ${agentType}`)
  }
}

export function loadAgentMemory(agentType, scope, cwd) {
  const filePath = memoryPath(agentType, scope, cwd)

  try {
    return readFileSync(filePath, 'utf-8').trim()
  } catch (err) {
    if (err.code === 'ENOENT') return ''
    throw new Error(`Failed to read agent memory file at ${filePath}: ${err.message}`, { cause: err })
  }
}

export function saveAgentMemory(agentType, scope, content, cwd) {
  const filePath = memoryPath(agentType, scope, cwd)

  try {
    atomicWriteFileSync(filePath, content)
  } catch (err) {
    throw new Error(`Failed to save agent memory file at ${filePath}: ${err.message}`, { cause: err })
  }
}

export function listAgentMemories(scope, cwd) {
  const dir = getMemoryDir(scope, cwd)

  try {
    return readdirSync(dir)
      .filter(file => file.endsWith('.md'))
      .map(file => file.replace(/\.md$/, ''))
      .filter(agentType => /^[A-Za-z0-9_.-]+$/.test(agentType) && agentType !== '.' && agentType !== '..')
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw new Error(`Failed to list agent memory directory at ${dir}: ${err.message}`, { cause: err })
  }
}

export function deleteAgentMemory(agentType, scope, cwd) {
  const filePath = memoryPath(agentType, scope, cwd)

  try {
    unlinkSync(filePath)
  } catch (err) {
    if (err.code === 'ENOENT') return
    throw new Error(`Failed to delete agent memory file at ${filePath}: ${err.message}`, { cause: err })
  }
}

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

export const __agentMemoryInternals = {
  getMemoryDir,
  memoryPath,
}
