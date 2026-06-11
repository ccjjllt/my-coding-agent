// ============================================================
// 权限系统入口
// ============================================================

// 规则类型
export {
  permissionRuleValueFromString,
  permissionRuleValueToString,
  escapeRuleContent,
  unescapeRuleContent,
} from './PermissionRule.mjs'

// 权限模式
export {
  PERMISSION_MODES,
  EXTERNAL_PERMISSION_MODES,
  permissionModeFromString,
  permissionModeTitle,
  permissionModeShortTitle,
  permissionModeSymbol,
  permissionModeDescription,
  isDefaultMode,
  isExternalPermissionMode,
} from './PermissionMode.mjs'

// 结果类型
export {
  allow,
  deny,
  ask,
  passthrough,
  isAllowed,
  isDenied,
  isAsk,
} from './PermissionResult.mjs'

// Shell 规则匹配
export {
  permissionRuleExtractPrefix,
  hasWildcards,
  matchWildcardPattern,
  parsePermissionRule,
  matchCommand,
  findMatchingRule,
  suggestionForExactCommand,
  suggestionForPrefix,
} from './shellRuleMatching.mjs'

// 拒绝熔断器
export {
  DENIAL_LIMITS,
  createDenialTrackingState,
  recordDenial,
  recordSuccess,
  shouldFallbackToPrompting,
} from './denialTracking.mjs'

// 文件系统沙箱
export {
  DANGEROUS_FILES,
  DANGEROUS_DIRECTORIES,
  toPosixPath,
  pathInWorkingPath,
  isDangerousFile,
  isInDangerousDirectory,
  hasSuspiciousWindowsPathPattern,
  checkPathSafety,
  pathInAllowedDirectories,
  normalizeCaseForComparison,
} from './filesystem.mjs'

// 危险模式
export {
  CROSS_PLATFORM_CODE_EXEC,
  DANGEROUS_BASH_PATTERNS,
  DANGEROUS_FILE_PATTERNS,
  DANGEROUS_GIT_PATTERNS,
  DANGEROUS_PERMISSION_PATTERNS,
  checkDangerousPatterns,
  isReadOnlyCommand,
  isDangerousCommand,
} from './dangerousPatterns.mjs'

// Bash 权限
export {
  bashToolHasPermission,
  getSuggestedRules,
} from './bashPermissions.mjs'

// Hint 侧通道
export {
  extractClaudeCodeHints,
  setPendingHint,
  clearPendingHint,
  markShownThisSession,
  getPendingHintSnapshot,
  hasShownHintThisSession,
  processToolOutput,
} from './claudeCodeHints.mjs'

// 安全工具白名单
export {
  isAutoModeAllowlistedTool,
  getAllowlistedTools,
} from './classifierDecision.mjs'

// 核心权限引擎
export {
  PermissionContext,
} from './permissions.mjs'
