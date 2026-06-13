// ============================================================
// 核心工具兼容入口：复用生产工具实现，避免测试与运行时分叉
// ============================================================

export { BashTool } from '../BashTool.mjs'
export { FileReadTool } from '../FileReadTool.mjs'
export { FileWriteTool } from '../FileWriteTool.mjs'
export { FileEditTool } from '../FileEditTool.mjs'
export { GrepTool } from '../GrepTool.mjs'
export { GlobTool } from '../GlobTool.mjs'

import { BashTool } from '../BashTool.mjs'
import { FileReadTool } from '../FileReadTool.mjs'
import { FileWriteTool } from '../FileWriteTool.mjs'
import { FileEditTool } from '../FileEditTool.mjs'
import { GrepTool } from '../GrepTool.mjs'
import { GlobTool } from '../GlobTool.mjs'

/**
 * 获取核心工具集合。
 */
export function getCoreTools() {
  return [BashTool, FileReadTool, FileWriteTool, FileEditTool, GrepTool, GlobTool]
}
