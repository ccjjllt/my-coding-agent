// ============================================================
// System Prompt 模块 — 统一入口
// ============================================================

export {
  DYNAMIC_BOUNDARY,
  SECTION_MARKERS,
  buildStaticPromptContent,
  buildDynamicPromptContent,
  AGENT_SYSTEM_PROMPT_TEMPLATE,
  COORDINATOR_SYSTEM_PROMPT_TEMPLATE,
} from './constants.mjs'

export { CacheBreakDetector } from './cacheBreakDetector.mjs'

export {
  buildEffectiveSystemPrompt,
  buildDefaultPrompt,
  buildCoordinatorPrompt,
  buildAgentPrompt,
  buildCustomPrompt,
  buildOverridePrompt,
  PRIORITY,
} from './builder.mjs'
