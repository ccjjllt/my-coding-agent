// ============================================================
// 钩子系统入口
// ============================================================

// 事件类型
export {
  HOOK_EVENTS,
  EVENT_DESCRIPTIONS,
  EVENT_MATCH_QUERY,
} from './hookEvents.mjs'

// 匹配器
export {
  matchesPattern,
  findMatchingHooks,
  evaluateIfCondition,
} from './hookMatcher.mjs'

// 执行器
export {
  execCommandHook,
  execHttpHook,
  execCallbackHook,
  parseHookDecision,
  EXIT_CODES,
} from './hookExecutor.mjs'

// 会话钩子
export {
  addSessionHook,
  addFunctionHook,
  removeSessionHook,
  removeFunctionHook,
  getSessionHooks,
  getFunctionHooks,
  clearSessionHooks,
  getSessionHooksStatus,
} from './sessionHooks.mjs'

// 配置
export {
  loadHooksConfig,
  getHooksForEvent,
  saveHooksConfig,
  validateHooksConfig,
} from './hooksConfig.mjs'

// 执行管线
export {
  executeHooks,
  runPreToolUseHooks,
  runPostToolUseHooks,
  runPostToolUseFailureHooks,
  runPermissionRequestHooks,
  runPermissionDeniedHooks,
  runUserPromptSubmitHooks,
  runSessionStartHooks,
  runSessionEndHooks,
  runStopHooks,
} from './hookPipeline.mjs'

// 竞速机制
export {
  racePermissionDecision,
  withTimeout,
} from './raceMechanism.mjs'
