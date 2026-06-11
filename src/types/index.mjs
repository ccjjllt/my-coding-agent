// ============================================================
// Tool 接口定义（完整版）
// ============================================================

/**
 * @typedef {Object} ToolDefinition
 * @property {string} name - 工具名称
 * @property {(input: Object) => string} [userFacingName] - 用户可见名称
 * @property {string|((input: Object, ctx: Object) => string)} description - 描述（支持动态）
 * @property {Object} inputSchema - JSON Schema 格式的输入定义
 * @property {(input: Object, context: ToolContext) => Promise<ToolResult>} call - 执行逻辑
 *
 * // 权限
 * @property {(input: Object) => boolean} [isReadOnly] - 是否只读（可并发）
 * @property {(input: Object) => boolean} [isDestructive] - 是否破坏性操作
 * @property {boolean} [canUseWithoutAsk] - 是否无需确认即可使用
 * @property {(input: Object, context: ToolContext) => Promise<PermissionResult>} [checkPermission]
 *
 * // 并发
 * @property {(input: Object) => boolean} [isConcurrencySafe] - 是否可并发执行
 *
 * // 搜索
 * @property {string} [searchHint] - ToolSearch 关键词提示
 * @property {boolean} [shouldDefer] - 是否延迟加载
 *
 * // UI 渲染
 * @property {(input: Object) => string} [renderToolUseMessage] - 渲染工具调用描述
 * @property {(output: Object) => string} [renderToolResultMessage] - 渲染结果摘要
 * @property {(output: Object) => string} [renderToolUseErrorMessage] - 渲染错误信息
 * @property {(progress: Object) => string} [renderToolUseProgressMessage] - 渲染进度
 *
 * // 工具分类
 * @property {'file'|'exec'|'ai'|'info'|'task'|'mode'|'other'} [category] - 工具分类
 */

/**
 * @typedef {Object} ToolResult
 * @property {string} output - 工具执行输出
 * @property {boolean} [isError] - 是否为错误
 * @property {Object} [metadata] - 附加元数据
 */

/**
 * @typedef {Object} ToolContext
 * @property {string} cwd - 当前工作目录
 * @property {AbortSignal} signal - 中断信号
 * @property {Object} permissionMode - 权限模式
 */

/**
 * 构建工具，填充默认值
 */
export function buildTool(def) {
  return {
    isReadOnly: () => false,
    isDestructive: () => false,
    isConcurrencySafe: () => false,
    canUseWithoutAsk: false,
    checkPermission: async (input) => ({ allowed: true }),
    userFacingName: () => def.name,
    renderToolUseMessage: (input) => formatInputPreview(def.name, input),
    renderToolResultMessage: (output) => truncate(String(output), 80),
    renderToolUseErrorMessage: (output) => truncate(String(output), 120),
    renderToolUseProgressMessage: () => null,
    category: 'other',
    searchHint: '',
    shouldDefer: false,
    ...def,
    description: typeof def.description === 'function' ? def.description : def.description,
  }
}

function formatInputPreview(name, input) {
  if (!input || typeof input !== 'object') return ''
  switch (name) {
    case 'Bash': return input.command?.slice(0, 60) || ''
    case 'FileRead': case 'FileWrite': case 'FileEdit': return input.file_path || ''
    case 'Glob': return input.pattern || ''
    case 'Grep': return input.pattern || ''
    case 'WebFetch': return input.url || ''
    case 'WebSearch': return input.query || ''
    case 'Agent': return input.prompt?.slice(0, 40) || ''
    default: return JSON.stringify(input).slice(0, 60)
  }
}

function truncate(s, max) {
  return s.length > max ? s.slice(0, max - 3) + '...' : s
}

/** 工具集合类型 */
