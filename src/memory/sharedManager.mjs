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
