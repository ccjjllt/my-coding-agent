import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync, closeSync, fsyncSync } from 'fs'
import { dirname, join } from 'path'
import { homedir } from 'os'

const MEMORY_SCOPES = {
  user: join(homedir(), '.chovy-code', 'agent-memory'),
  project: '.chovy-code',
  local: join(homedir(), '.chovy-code', 'agent-memory-local'),
}

function getMemoryDir(scope, cwd) {
  if (scope === 'project') {
    return join(cwd, MEMORY_SCOPES.project, 'agent-memory')
  }
  return MEMORY_SCOPES[scope]
}

function memoryPath(agentType, scope, cwd) {
  return join(getMemoryDir(scope, cwd), `${agentType}.md`)
}

function atomicWriteFileSync(filePath, content) {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tempPath = join(dir, `.${Date.now()}-${randomUUID()}.tmp`)
  let fd
  try {
    fd = openSync(tempPath, 'w')
    writeFileSync(fd, content, 'utf-8')
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(tempPath, filePath)
    syncDirectory(dir)
  } catch (err) {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
    try { rmSync(tempPath, { force: true }) } catch {}
    throw err
  }
}

function syncDirectory(dir) {
  let fd
  try {
    fd = openSync(dir, 'r')
    fsyncSync(fd)
  } catch {
    // Some platforms/filesystems do not support opening directories for fsync.
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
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
