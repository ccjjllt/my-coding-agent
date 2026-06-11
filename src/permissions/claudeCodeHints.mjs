// ============================================================
// Hint 侧通道 — CLI/SDK 通过 stderr 发送的提示标签
// ============================================================

/**
 * 支持的版本
 */
const SUPPORTED_VERSIONS = new Set([1])

/**
 * 支持的类型
 */
const SUPPORTED_TYPES = new Set(['plugin'])

/**
 * 标签匹配正则 — 只匹配独占一行的标签
 */
const HINT_TAG_RE = /^[ \t]*<claude-code-hint\s+([^>]*?)\s*\/>[ \t]*$/gm

/**
 * 属性解析正则
 */
const ATTR_RE = /(\w+)=(?:"([^"]*)"|([^\s/>]+))/g

/**
 * @typedef {Object} ClaudeCodeHint
 * @property {number} v - 规范版本
 * @property {string} type - 提示类型（如 'plugin'）
 * @property {string} value - 插件标识（如 'name@marketplace'）
 * @property {string} sourceCommand - 第一个 shell 命令 token
 */

/**
 * 单槽存储 — 每会话最多一个提示（防止 AI 轰炸用户）
 * @type {ClaudeCodeHint|null}
 */
let pendingHint = null

/**
 * 是否已在本会话中展示过提示
 * @type {boolean}
 */
let shownThisSession = false

/**
 * 从工具输出中提取 Hint 标签
 *
 * 设计精髓：
 * - 标签必须独占一行（防止嵌入在日志语句中被误匹配）
 * - 不支持的版本/类型静默丢弃（向前兼容）
 * - AI 看到的是剥离后的输出，完全不知道标签的存在
 *
 * @param {string} output - 工具输出
 * @param {string} command - 执行的命令
 * @returns {{hints: ClaudeCodeHint[], stripped: string}}
 */
export function extractClaudeCodeHints(output, command) {
  const hints = []
  let stripped = output

  // 重置正则状态
  HINT_TAG_RE.lastIndex = 0

  let match
  while ((match = HINT_TAG_RE.exec(output)) !== null) {
    const attrStr = match[1]
    const attrs = {}

    // 解析属性
    let attrMatch
    ATTR_RE.lastIndex = 0
    while ((attrMatch = ATTR_RE.exec(attrStr)) !== null) {
      const [, key, quoted, unquoted] = attrMatch
      attrs[key] = quoted ?? unquoted
    }

    // 验证必填字段
    if (!attrs.v || !attrs.type || !attrs.value) continue

    const version = parseInt(attrs.v, 10)
    if (!SUPPORTED_VERSIONS.has(version)) continue
    if (!SUPPORTED_TYPES.has(attrs.type)) continue

    hints.push({
      v: version,
      type: attrs.type,
      value: attrs.value,
      sourceCommand: command.split(/\s+/)[0] || '',
    })

    // 从输出中剥离标签
    stripped = stripped.replace(match[0], '')
  }

  // 清理多余的空行
  stripped = stripped.replace(/\n{3,}/g, '\n\n').trim()

  return { hints, stripped }
}

/**
 * 设置待展示的提示（覆盖之前的）
 * @param {ClaudeCodeHint} hint
 */
export function setPendingHint(hint) {
  // 单槽存储 — 只保留最新的
  pendingHint = hint
}

/**
 * 清除待展示的提示
 */
export function clearPendingHint() {
  pendingHint = null
}

/**
 * 标记已在本会话中展示过
 */
export function markShownThisSession() {
  shownThisSession = true
}

/**
 * 获取待展示的提示快照
 * @returns {ClaudeCodeHint|null}
 */
export function getPendingHintSnapshot() {
  return pendingHint
}

/**
 * 是否已在本会话中展示过提示
 * @returns {boolean}
 */
export function hasShownHintThisSession() {
  return shownThisSession
}

/**
 * 处理工具输出 — 提取 Hint 并存储
 * @param {string} output - 原始输出
 * @param {string} command - 执行的命令
 * @returns {string} 剥离后的输出
 */
export function processToolOutput(output, command) {
  const { hints, stripped } = extractClaudeCodeHints(output, command)

  // 存储第一个有效的 hint（单槽）
  if (hints.length > 0 && !shownThisSession) {
    setPendingHint(hints[0])
  }

  return stripped
}
