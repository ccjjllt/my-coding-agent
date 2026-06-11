// ============================================================
// 成本追踪器 — 全局成本状态管理
// ============================================================

import { calculateUSDCost, formatCostUSD } from './modelCost.mjs'

/**
 * @typedef {Object} ModelUsage
 * @property {number} inputTokens
 * @property {number} outputTokens
 * @property {number} cacheReadInputTokens
 * @property {number} cacheCreationInputTokens
 * @property {number} costUSD
 * @property {number} contextWindow
 * @property {number} maxOutputTokens
 */

/**
 * @typedef {Object} CostState
 * @property {number} totalCostUSD - 总花费
 * @property {number} totalAPIDuration - API 总耗时 (ms)
 * @property {number} totalAPIDurationWithoutRetries - 不含重试
 * @property {number} totalToolDuration - 工具执行耗时 (ms)
 * @property {number} totalLinesAdded - 新增代码行
 * @property {number} totalLinesRemoved - 删除代码行
 * @property {boolean} hasUnknownModelCost - 是否有未知模型定价
 * @property {Object<string, ModelUsage>} modelUsage - 按模型统计
 * @property {number} startTime - 会话开始时间
 */

/**
 * 创建初始状态
 * @returns {CostState}
 */
function createInitialState() {
  return {
    totalCostUSD: 0,
    totalAPIDuration: 0,
    totalAPIDurationWithoutRetries: 0,
    totalToolDuration: 0,
    totalLinesAdded: 0,
    totalLinesRemoved: 0,
    hasUnknownModelCost: false,
    modelUsage: {},
    startTime: Date.now(),
  }
}

/**
 * 全局成本状态
 * @type {CostState}
 */
let state = createInitialState()

/**
 * 累加模型使用量
 *
 * @param {string} model - 模型名
 * @param {object} usage - token 使用量
 * @param {number} costUSD - 本次成本
 */
function addToModelUsage(model, usage, costUSD) {
  if (!state.modelUsage[model]) {
    state.modelUsage[model] = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      costUSD: 0,
      contextWindow: 0,
      maxOutputTokens: 0,
    }
  }

  const mu = state.modelUsage[model]
  mu.inputTokens += usage.inputTokens || 0
  mu.outputTokens += usage.outputTokens || 0
  mu.cacheReadInputTokens += usage.cacheReadInputTokens || 0
  mu.cacheCreationInputTokens += usage.cacheCreationInputTokens || 0
  mu.costUSD += costUSD

  if (usage.contextWindow) mu.contextWindow = usage.contextWindow
  if (usage.maxOutputTokens) mu.maxOutputTokens = usage.maxOutputTokens
}

/**
 * 累加会话成本
 *
 * 在每次 API 响应后调用
 *
 * @param {number} costUSD - 本次成本
 * @param {object} usage - token 使用量
 * @param {string} model - 模型名
 * @returns {number} 累计总成本
 */
export function addToTotalSessionCost(costUSD, usage, model) {
  state.totalCostUSD += costUSD
  addToModelUsage(model, usage, costUSD)
  return state.totalCostUSD
}

/**
 * 记录 API 耗时
 *
 * @param {number} durationMs
 * @param {boolean} [wasRetry=false]
 */
export function recordAPIDuration(durationMs, wasRetry = false) {
  state.totalAPIDuration += durationMs
  if (!wasRetry) {
    state.totalAPIDurationWithoutRetries += durationMs
  }
}

/**
 * 记录工具执行耗时
 *
 * @param {number} durationMs
 */
export function recordToolDuration(durationMs) {
  state.totalToolDuration += durationMs
}

/**
 * 记录代码变更
 *
 * @param {number} added
 * @param {number} removed
 */
export function recordCodeChanges(added, removed) {
  state.totalLinesAdded += added
  state.totalLinesRemoved += removed
}

/**
 * 从 API usage 数据计算并累加成本
 *
 * @param {string} model
 * @param {object} usage - API 返回的 usage
 * @returns {number} 本次成本
 */
export function recordUsage(model, usage) {
  const cost = calculateUSDCost(model, usage)
  addToTotalSessionCost(cost, usage, model)
  return cost
}

/**
 * 获取当前状态
 * @returns {CostState}
 */
export function getCostState() {
  return { ...state }
}

/**
 * 获取总成本
 * @returns {number}
 */
export function getTotalCost() {
  return state.totalCostUSD
}

/**
 * 获取按模型的使用统计
 * @returns {Object<string, ModelUsage>}
 */
export function getModelUsage() {
  return { ...state.modelUsage }
}

/**
 * 获取状态摘要
 * @returns {object}
 */
export function getCostSummary() {
  const uptime = (Date.now() - state.startTime) / 1000
  const models = Object.keys(state.modelUsage)

  return {
    totalCostUSD: state.totalCostUSD,
    totalCostFormatted: formatCostUSD(state.totalCostUSD),
    uptime,
    uptimeFormatted: formatDuration(uptime),
    totalAPIDuration: state.totalAPIDuration,
    totalAPIDurationFormatted: formatDuration(state.totalAPIDuration / 1000),
    totalToolDuration: state.totalToolDuration,
    totalToolDurationFormatted: formatDuration(state.totalToolDuration / 1000),
    totalLinesAdded: state.totalLinesAdded,
    totalLinesRemoved: state.totalLinesRemoved,
    models,
    modelUsage: state.modelUsage,
    hasUnknownModelCost: state.hasUnknownModelCost,
  }
}

/**
 * 重置状态
 */
export function resetCostState() {
  state = createInitialState()
}

/**
 * 恢复状态（用于会话恢复）
 *
 * @param {Partial<CostState>} saved
 */
export function restoreCostState(saved) {
  state = {
    ...state,
    ...saved,
    modelUsage: saved.modelUsage || {},
    startTime: saved.startTime || Date.now(),
  }
}

/**
 * 格式化持续时间
 * @param {number} seconds
 * @returns {string}
 */
function formatDuration(seconds) {
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}

/**
 * 格式化成本摘要为字符串
 * @returns {string}
 */
export function formatCostSummary() {
  const s = getCostSummary()
  const parts = []

  parts.push(`cost:${s.totalCostFormatted}`)

  if (s.totalAPIDuration > 0) {
    parts.push(`api:${s.totalAPIDurationFormatted}`)
  }

  if (s.totalToolDuration > 0) {
    parts.push(`tools:${s.totalToolDurationFormatted}`)
  }

  if (s.totalLinesAdded > 0 || s.totalLinesRemoved > 0) {
    parts.push(`+${s.totalLinesAdded}/-${s.totalLinesRemoved} lines`)
  }

  return parts.join(' · ')
}
