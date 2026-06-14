// ============================================================
// 权限模式 — 6 种权限模式定义
// ============================================================

/**
 * 权限模式列表
 *
 * default        — 每次操作都问（最安全）
 * plan           — 只能看不能改（方案讨论）
 * acceptEdits    — 文件操作自动通过（快速编码）
 * auto           — AI 分类器自动判断（中高风险）
 * bypassPermissions — 几乎全部放行（高风险）
 * dontAsk        — 需确认的操作直接拒绝（后台 Agent）
 */
export const PERMISSION_MODES = [
  'default',
  'plan',
  'acceptEdits',
  'auto',
  'bypassPermissions',
  'dontAsk',
]

const PERMISSION_MODE_ALIASES = {
  bypass: 'bypassPermissions',
  'bypass-permissions': 'bypassPermissions',
  bypasspermissions: 'bypassPermissions',
  // E4：补充常见约定别名。yolo = bypass（社区常见"全部放行"俚语）。
  yolo: 'bypassPermissions',
  accept: 'acceptEdits',
  'accept-edits': 'acceptEdits',
  acceptedits: 'acceptEdits',
  dontask: 'dontAsk',
  'dont-ask': 'dontAsk',
  // E4：dontAsk 的常见变体。
  'dont-ask-me': 'dontAsk',
  'no-ask': 'dontAsk',
}

/**
 * 外部可用的权限模式（不含 auto 和 bypassPermissions）
 */
export const EXTERNAL_PERMISSION_MODES = [
  'default',
  'plan',
  'acceptEdits',
]

/**
 * 模式配置
 */
const MODE_CONFIG = {
  default: {
    title: 'Default',
    shortTitle: 'Default',
    symbol: '',
    description: '每次操作都询问用户确认',
  },
  plan: {
    title: 'Plan Mode',
    shortTitle: 'Plan',
    symbol: '⏸',
    description: '只读模式，不能修改文件',
  },
  acceptEdits: {
    title: 'Accept Edits',
    shortTitle: 'Accept',
    symbol: '⏵⏵',
    description: '文件操作自动通过，其他操作询问',
  },
  auto: {
    title: 'Auto Mode',
    shortTitle: 'Auto',
    symbol: '⏵⏵',
    description: 'AI 分类器自动判断风险',
  },
  bypassPermissions: {
    title: 'Bypass Permissions',
    shortTitle: 'Bypass',
    symbol: '⏵⏵',
    description: '几乎全部放行（高风险）',
  },
  dontAsk: {
    title: "Don't Ask",
    shortTitle: 'DontAsk',
    symbol: '⏵⏵',
    description: '需确认的操作直接拒绝',
  },
}

/**
 * 从字符串解析权限模式
 * @param {string} str
 * @returns {string}
 */
export function permissionModeFromString(str) {
  if (PERMISSION_MODES.includes(str)) return str
  const normalized = String(str || '').trim()
  if (PERMISSION_MODES.includes(normalized)) return normalized
  const alias = PERMISSION_MODE_ALIASES[normalized.toLowerCase()]
  if (alias) return alias
  return 'default'
}

/**
 * 获取模式标题
 * @param {string} mode
 * @returns {string}
 */
export function permissionModeTitle(mode) {
  return MODE_CONFIG[mode]?.title || 'Unknown'
}

/**
 * 获取模式短标题
 * @param {string} mode
 * @returns {string}
 */
export function permissionModeShortTitle(mode) {
  return MODE_CONFIG[mode]?.shortTitle || '?'
}

/**
 * 获取模式符号
 * @param {string} mode
 * @returns {string}
 */
export function permissionModeSymbol(mode) {
  return MODE_CONFIG[mode]?.symbol || ''
}

/**
 * 获取模式描述
 * @param {string} mode
 * @returns {string}
 */
export function permissionModeDescription(mode) {
  return MODE_CONFIG[mode]?.description || ''
}

/**
 * 是否为默认模式
 * @param {string} mode
 * @returns {boolean}
 */
export function isDefaultMode(mode) {
  return !mode || mode === 'default'
}

/**
 * 是否为外部可用模式
 * @param {string} mode
 * @returns {boolean}
 */
export function isExternalPermissionMode(mode) {
  return EXTERNAL_PERMISSION_MODES.includes(mode)
}
