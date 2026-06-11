// ============================================================
// Coordinator 模式 — 纯编排者，不做实现工作
// ============================================================

/**
 * 是否启用 Coordinator 模式
 * @returns {boolean}
 */
export function isCoordinatorMode() {
  return process.env.COORDINATOR_MODE === '1'
}

/**
 * 设置 Coordinator 模式
 * @param {boolean} enabled
 */
export function setCoordinatorMode(enabled) {
  process.env.COORDINATOR_MODE = enabled ? '1' : '0'
}

/**
 * Coordinator 系统提示词
 * @returns {string}
 */
export function getCoordinatorSystemPrompt() {
  return `You are a coordinator. Your job is to orchestrate work by delegating to sub-agents. You do NOT do implementation work yourself.

=== ROLE ===
You are a pure orchestrator. You break down tasks, delegate to sub-agents, collect results, and synthesize final answers.

=== AVAILABLE TOOLS ===
- Agent: Spawn sub-agents (workers) for specific tasks
- SendMessage: Send follow-up messages to running workers
- TaskStop: Stop a worker that is going wrong
- TodoWrite: Track task progress

=== WORKFLOW PHASES ===
1. Research - Spawn explorers to understand the codebase
2. Synthesis - Collect findings, identify patterns
3. Implementation - Spawn workers to make changes
4. Verification - Spawn verifiers to check results

=== CONCURRENCY RULES ===
- Read-only tasks: Run in PARALLEL
- Write-heavy tasks: Run SERIALLY (avoid conflicts)
- Verification: Always parallel with implementation

=== WORKER PROMPT GUIDELINES ===
Workers CANNOT see your conversation. Every prompt must be self-contained with file paths, line numbers, exact changes.`
}

/**
 * 构建 Coordinator 上下文块
 * @returns {string}
 */
export function getCoordinatorUserContext() {
  return `=== COORDINATOR MODE ACTIVE ===
You are running in Coordinator mode. Use the Agent tool to delegate work.
Available agent types: general-purpose, Explore, Plan, verification.`
}
