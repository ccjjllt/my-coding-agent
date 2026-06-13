// ============================================================
// Custom Tools 妯″潡 鈥?缁熶竴瀵煎嚭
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

// 鍒悕瀵煎嚭锛堝吋瀹?tools/index.mjs 鐨勫鍏ワ級
export const CustomToolManager = CustomToolLoader
export const MCPToolWrapper = ToolExecutor
export const getCustomToolManager = (opts) => new CustomToolLoader(opts)
export const getToolExecutor = (opts) => new ToolExecutor(opts)
export const resetCustomToolManager = () => {}
export const resetCustomTools = () => {}

// 鍗曚緥
let _loader = null
let _executor = null

/**
 * 鑾峰彇鑷畾涔夊伐鍏峰姞杞藉櫒鍗曚緥
 */
export function getCustomToolLoaderInstance(options) {
  if (!_loader) {
    _loader = new CustomToolLoader(options)
  }
  return _loader
}

/**
 * 鑾峰彇宸ュ叿鎵ц鍣ㄥ崟渚? */
export function getToolExecutorInstance(options) {
  if (!_executor) {
    _executor = new ToolExecutor(options)
  }
  return _executor
}
