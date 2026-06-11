// ============================================================
// 成本与上下文管理系统入口
// ============================================================

// 成本计算
export {
  COST_TIERS,
  getModelCosts,
  calculateUSDCost,
  formatCostUSD,
  getAvailableCostTiers,
} from './modelCost.mjs'

// 成本追踪
export {
  addToTotalSessionCost,
  recordAPIDuration,
  recordToolDuration,
  recordCodeChanges,
  recordUsage,
  getCostState,
  getTotalCost,
  getModelUsage,
  getCostSummary,
  resetCostState,
  restoreCostState,
  formatCostSummary,
} from './costTracker.mjs'

// 上下文窗口
export {
  MODEL_CONTEXT_WINDOWS,
  DEFAULT_CONTEXT_WINDOW,
  MAX_OUTPUT_TOKENS_FOR_SUMMARY,
  getContextWindowForModel,
  getModelMaxOutputTokens,
  getEffectiveContextWindow,
  supports1MContext,
} from '../compact/contextWindows.mjs'

// Auto Compact
export {
  getAutoCompactThresholds,
  shouldAutoCompact,
  calculateTokenWarningState,
  recordCompactFailure,
  recordCompactSuccess,
  getCircuitBreakerStatus,
} from '../compact/autoCompact.mjs'

// 压缩引擎
export {
  compactConversation,
  partialCompact,
  estimateCompactSavings,
} from '../compact/compactEngine.mjs'

// Token 预算
export {
  parseTokenBudget,
  TokenBudget,
} from '../compact/tokenBudget.mjs'

// Token 计数（从 query 模块重新导出）
export {
  estimateTokens,
  estimateMessagesTokens,
  estimateBlockTokens,
  getTokenCountFromUsage,
  normalizeUsage,
  tokenCountWithEstimation,
} from '../query/tokenCounter.mjs'
