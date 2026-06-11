export { QueryEngine } from './QueryEngine.mjs'
export { query } from './query.mjs'
export { estimateTokens, estimateMessagesTokens } from './tokenCounter.mjs'
export { normalizeMessagesForAPI, toAPIMessage, createUserMessage, createAssistantMessage, createToolResultMessage } from './messageUtils.mjs'

// Re-export from new system-prompt module (promptBuilder.mjs 保留向后兼容)
export { buildEffectiveSystemPrompt, CacheBreakDetector, DYNAMIC_BOUNDARY } from '../system-prompt/index.mjs'
