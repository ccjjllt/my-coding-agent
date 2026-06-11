import { createHash } from 'crypto'
import { join } from 'path'

const MEMORY_BASE = '.claude/memory'

export function projectHash(projectPath) {
  return createHash('sha256')
    .update(projectPath)
    .digest('hex')
    .slice(0, 12)
}

export function memoryDir(projectPath) {
  return join(MEMORY_BASE, 'projects', projectHash(projectPath))
}