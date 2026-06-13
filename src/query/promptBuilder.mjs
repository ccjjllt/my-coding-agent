// ============================================================
// System Prompt Builder (Legacy → 委托给 src/system-prompt/)
// ============================================================
// 此文件保留向后兼容，实际逻辑移至 src/system-prompt/

export {
  buildEffectiveSystemPrompt,
  buildDefaultPrompt,
  buildCoordinatorPrompt,
  buildAgentPrompt,
  buildCustomPrompt,
  buildOverridePrompt,
  readChovyProjectInstructions,
  getGitStatus,
  getModelInfo,
  PRIORITY,
} from '../system-prompt/builder.mjs'

export {
  SECTION_MARKERS,
} from '../system-prompt/constants.mjs'
