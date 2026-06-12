// ============================================================
// Custom Tools 模块 �?统一导出
// ============================================================

export {
  schema,
  fromJSONSchema,
  validateToolInput,
} from './ToolSchema.mjs'

export {
  createTool,
  CustomToolLoader,
} from './CustomToolLoader.mjs'

export {
  createToolContext,
  ToolExecutor,
} from './ToolContext.mjs'

import { CustomToolLoader } from './CustomToolLoader.mjs'
import { ToolExecutor } from './ToolContext.mjs'

// 别名导出（兼�?tools/index.mjs 的导入）
export const CustomToolManager = CustomToolLoader
export const MCPToolWrapper = ToolExecutor
export const getCustomToolManager = (opts) => new CustomToolLoader(opts)
export const getToolExecutor = (opts) => new ToolExecutor(opts)
export const resetCustomToolManager = () => {}
export const resetCustomTools = () => {}

// 单例
let _loader = null
let _executor = null

/**
 * 获取自定义工具加载器单例
 */
export function getCustomToolLoaderInstance(options) {
  if (!_loader) {
    _loader = new CustomToolLoader(options)
  }
  return _loader
}

/**
 * 获取工具执行器单�? */
export function getToolExecutorInstance(options) {
  if (!_executor) {
    _executor = new ToolExecutor(options)
  }
  return _executor
}
