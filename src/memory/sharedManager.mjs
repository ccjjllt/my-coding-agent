import { MemoryManager } from './MemoryManager.mjs'

let sharedManager = null
let sharedBaseDir = null

export function getMemoryManager(baseDir) {
  if (!sharedManager || sharedBaseDir !== baseDir) {
    if (sharedManager) sharedManager.close()
    sharedManager = new MemoryManager(baseDir)
    sharedBaseDir = baseDir
  }
  return sharedManager
}

export function closeMemoryManager(baseDir = null) {
  if (!sharedManager) return false
  if (baseDir && sharedBaseDir !== baseDir) return false
  sharedManager.close()
  sharedManager = null
  sharedBaseDir = null
  return true
}
