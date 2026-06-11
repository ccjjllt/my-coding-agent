// ============================================================
// 安全工具白名单 — Auto 模式下直接放行的工具
// ============================================================

/**
 * Auto 模式下安全的工具列表（不需要 AI 分类器检查）
 *
 * 包含：
 * - 只读文件操作
 * - 搜索/只读工具
 * - 任务管理（元数据操作）
 * - UI 相关
 * - 内部分类器工具
 */
const SAFE_YOLO_ALLOWLISTED_TOOLS = new Set([
  // 只读文件操作
  'FileRead',
  'Read',

  // 搜索/只读
  'Grep',
  'Glob',
  'LSP',
  'WebSearch',
  'WebFetch',

  // 任务管理（元数据操作）
  'TodoWrite',

  // UI 相关
  'AskUserQuestion',
])

/**
 * 检查工具是否在 Auto 模式白名单中
 * @param {string} toolName
 * @returns {boolean}
 */
export function isAutoModeAllowlistedTool(toolName) {
  return SAFE_YOLO_ALLOWLISTED_TOOLS.has(toolName)
}

/**
 * 获取白名单中的工具列表
 * @returns {string[]}
 */
export function getAllowlistedTools() {
  return Array.from(SAFE_YOLO_ALLOWLISTED_TOOLS)
}
