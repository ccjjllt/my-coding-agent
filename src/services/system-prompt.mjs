// ============================================================
// 模块 7: System Prompt 构建 (Legacy → 委托给新模块)
// ============================================================
// 保留向后兼容，实际逻辑移至 src/system-prompt/

export {
  buildEffectiveSystemPrompt,
  buildDefaultPrompt,
  buildCoordinatorPrompt,
  buildAgentPrompt,
  buildCustomPrompt,
  buildOverridePrompt,
  readClaudeMd,
  getGitStatus,
  getModelInfo,
} from '../system-prompt/builder.mjs'

export {
  DYNAMIC_BOUNDARY,
  SECTION_MARKERS,
} from '../system-prompt/constants.mjs'

export { CacheBreakDetector } from '../system-prompt/cacheBreakDetector.mjs'

// 保留旧版 buildSystemPrompt 向后兼容
import { buildEffectiveSystemPrompt } from '../system-prompt/builder.mjs'

/**
 * @deprecated 使用 buildEffectiveSystemPrompt 替代
 */
export async function buildSystemPrompt({ tools, cwd, customPrompt }) {
  return buildEffectiveSystemPrompt({
    tools,
    cwd,
    customSystemPrompt: customPrompt,
  })
}
