[90m[MiMo (OpenAI) / mimo-v2.5-pro / build][0m

[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
Let me directly search the project.[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
Now I have a comprehensive picture. Let me also check one more thing - the `Chovy-Code-reference` reference for context handling.[33m
Tool: Read[0m
[33m
Tool: Glob[0m
[90m  Done[0m
[90m  Done[0m
---

# 长上下文 & Agent Memory 审计报告

## 模块覆盖范围

| 模块 | 文件 |
|------|------|
| Auto Compact | `src/compact/autoCompact.mjs` |
| Compact Engine | `src/compact/compactEngine.mjs` |
| Token Budget | `src/compact/tokenBudget.mjs` |
| Context Windows | `src/compact/contextWindows.mjs` |
| Context Manager | `src/services/context.mjs` |
| Context Compactor | `src/session/ContextCompactor.mjs` |
| ContextRebuilder | `src/context/ContextRebuilder.mjs` |
| AutoCheckpoint | `src/context/AutoCheckpoint.mjs` |
| Token Estimator | `src/context/TokenEstimator.mjs`, `src/query/tokenCounter.mjs` |
| CheckpointManager | `src/memory/CheckpointManager.mjs` |
| MemoryManager | `src/memory/MemoryManager.mjs` |
| MemoryStore | `src/memory/MemoryStore.mjs` |
| MemoryRecall | `src/memory/MemoryRecall.mjs` |
| Agent Loop | `src/services/agent-loop.mjs` |

参考: Chovy-Code-reference (`packages/opencode/src/session/compaction.ts`, `overflow.ts`), cc-haha-main (`src/services/compact/compact.ts`, `autoCompact.ts`, `microCompact.ts`, `reactiveCompact.ts`)

---

## 问题 1 (P0/CRITICAL): 两套 Token 估算器，精度差 3-5x

**证据:**
- `src/context/TokenEstimator.mjs:1` — `CHARS_PER_TOKEN = 4`, 纯字符除法，不区分中英文
- `src/query/tokenCounter.mjs:12-18` — 区分中英文比例的混合估算器
- `src/services/context.mjs:12-19` — 第三份独立的 `estimateTokens` 函数，与 `tokenCounter.mjs` 逻辑相同但未引用
- `src/session/ContextCompactor.mjs:306-309` — 第四份 `estimateTokens`，简单 `length / 4`

**影响:**
- `ContextRebuilder._getTokenBudget()` 使用 `model.contextWindow || 120000`，不调用 `contextWindows.mjs` 的模型查找
- `MemoryManager.loadContext()` 使用 `TOKEN_BUDGET * 4 = 8000 chars` 硬截断，与 token 估算器无关
- 同一段中文文本，`TokenEstimator` 估算值是 `tokenCounter` 的 ~2.5x

**修复建议:**
- 统一为单一 `estimateTokens` 模块，删除 `TokenEstimator.mjs` 中的独立实现
- `ContextRebuilder._getTokenBudget()` 应调用 `getEffectiveContextWindow(model)` 而非硬编码 fallback
- `ContextCompactor` 应引用统一估算器

**测试建议:**
- 中英文混合文本的 token 估算精度测试
- `ContextRebuilder` 与 `contextWindows.mjs` 模型表的一致性测试

---

## 问题 2 (P0/CRITICAL): `compactEngine` 摘要截断用 `chars` 而非 tokens

**证据:**
- `src/compact/compactEngine.mjs:98-99`:
  ```js
  if (estimateTokens(summary) > MAX_SUMMARY_TOKENS) {
    summary = summary.slice(0, MAX_SUMMARY_TOKENS * 4) // 粗略截断
  }
  ```
  注释已承认是"粗略截断"，将 token 预算乘 4 当作字符数。对中文内容会多截断 2.5x。

- `compactEngine.mjs:169` 的 `partialCompact` 同样:
  ```js
  const truncated = content.slice(0, maxResultTokens * 4)
  ```

**对比 cc-haha:**
- cc-haha 的 `compact.ts` 使用结构化的 `tokenCountFromLastAPIResponse` + `roughTokenCountEstimationForMessages` 双重验证
- cc-haha 有 prompt-too-long 重试循环 (`truncateHeadForPTLRetry`)，当前项目完全缺失

**修复建议:**
- 截断逻辑改为 `slice` 到 `maxSummaryTokens * charsPerToken(检测到的比例)`
- 增加 PTL (Prompt-Too-Long) 重试机制

**测试建议:**
- 纯中文摘要截断后 token 数不超过 `MAX_SUMMARY_TOKENS` 的断言
- 模拟 API 返回 prompt-too-long 的重试测试

---

## 问题 3 (P1/HIGH): 三套并行的上下文管理器未整合

**证据:**

存在三套独立且互不调用的压缩系统:

1. **`ContextManager`** (`src/services/context.mjs`) — `AgentLoop` 使用，85% 阈值触发，`compactSummary` 字符串追加
2. **`compactEngine`** (`src/compact/compactEngine.mjs`) — 独立模块，12 turns 保留，输出 `messages` 数组替换
3. **`ContextCompactor`** (`src/session/ContextCompactor.mjs`) — 与 `SessionManager` 绑定，使用 `parts` 概念

`AgentLoop.run()` (agent-loop.mjs:88-108) 调用 `contextManager.compact()`，但从未调用 `compactEngine` 或 `ContextCompactor`。

`compactEngine.recordCompactSuccess/Failure` 被 `compactEngine.compactConversation` 内部调用，但 `autoCompact.mjs` 的熔断器与 `compactEngine` 的熔断器是**独立的两套**。

**对比 Chovy Code:**
- Chovy Code 用 Effect-TS 将 `SessionCompaction` 统一为单一 Service，所有路径 (auto/manual/partial/overflow) 走同一管线

**修复建议:**
- 选定 `compactEngine` 作为唯一压缩实现
- `AgentLoop` 应调用 `compactConversation` 而非 `contextManager.compact()`
- 删除 `ContextCompactor` 或将其降级为 `compactEngine` 的包装

**测试建议:**
- 端到端测试: agent loop 触发 auto compact 后上下文正确缩减

---

## 问题 4 (P1/HIGH): `autoCompact` 熔断器是模块级全局变量，无法跨实例隔离

**证据:**
- `src/compact/autoCompact.mjs:19-22`:
  ```js
  let circuitBreaker = {
    consecutiveFailures: 0,
    disabled: false,
  }
  ```
  模块级 `let`，所有 `AgentLoop` 实例共享同一熔断器状态。

- `compactEngine.mjs:102` 调用 `recordCompactSuccess()`, `compactEngine.mjs:104` 调用 `recordCompactFailure()` — 但这两个函数操作的是 `autoCompact.mjs` 的模块级状态。

**对比 cc-haha:**
- cc-haha 的 `AutoCompactTrackingState` 是实例级的，通过参数传递给 `autoCompactIfNeeded`

**修复建议:**
- 熔断器状态改为类实例属性，通过构造函数注入
- 或至少暴露 `resetCircuitBreaker()` 用于测试和多会话场景

**测试建议:**
- 连续 3 次失败后熔断器激活的测试
- 成功压缩后熔断器重置的测试
- 多 AgentLoop 实例的熔断器隔离测试

---

## 问题 5 (P1/HIGH): `ContextRebuilder` 与 `MemoryManager` 读取重复，上下文注入顺序不透明

**证据:**
- `ContextRebuilder.rebuild()` 按 priority 1-6 加载 6 个 section
- `MemoryManager.loadContext()` 独立加载 global + project memory
- 两者都读取 `MEMORY.md`，可能注入同一内容两次
- `ContextRebuilder._readProjectMemory()` 使用 `projectHash(this.cwd)`
- `MemoryManager.loadContext()` 也用 `projectHash(projectPath)` 读同一路径

**对比 cc-haha:**
- cc-haha 的 `MemoryRecall` 使用 LLM 选择 + BM25 关键词排序，按相关性而非固定优先级注入
- cc-haha 有 `memoryFreshnessNote` 标注记忆新鲜度

**修复建议:**
- `ContextRebuilder` 应通过 `MemoryManager.loadContext()` 获取 memory 部分，避免双重读取
- 去重逻辑: 如果 checkpoint 中已包含 project memory 摘要，不重复注入

**测试建议:**
- checkpoint + project memory 同时存在时不重复注入的断言
- memory 总 token 不超过预算的断言

---

## 问题 6 (P1/HIGH): `AutoCheckpoint` 仅基于 turn 计数，不考虑 token 压力

**证据:**
- `src/context/AutoCheckpoint.mjs`:
  ```js
  constructor(checkpointManager, interval = 5) {
    this.interval = interval
    this.turnCount = 0
  }
  async shouldCheckpoint() {
    this.turnCount++
    return this.turnCount > this.interval
  }
  ```
  固定每 5 turns checkpoint，不考虑上下文压力。

**对比 Chovy Code:**
- Chovy Code 在 compaction 前自动 checkpoint，确保 compaction 失败时可恢复
- cc-haha 有 `reactiveCompact` 在 API 返回 413 时自动触发

**修复建议:**
- `shouldCheckpoint` 增加 token 压力判断: 当 `tokenUsage > 70%` 时缩短 interval
- 在 compact 操作前强制 checkpoint
- 增加 crash recovery: 从最近 checkpoint 恢复的能力

**测试建议:**
- 高 token 压力下 checkpoint 频率增加的测试
- compact 前自动 checkpoint 的测试

---

## 问题 7 (P2/MEDIUM): `CheckpointManager` 无大小限制，checkpoint 本身可能超大

**证据:**
- `src/memory/CheckpointManager.mjs:10-16`: `save()` 直接 `writeFile`，无 token 检查
- `CheckpointManager._toMarkdown()` 拼接所有 sections，`content.currentWork` 可能包含大量工具输出
- `ContextRebuilder.rebuild()` 读取 checkpoint 作为 Priority 1，但 checkpoint 可能本身占用全部预算

**修复建议:**
- `save()` 时检查 markdown 大小，超过阈值 (如 10K tokens) 时截断 `currentWork`
- `rebuild()` 中 checkpoint section 应有 token 上限

**测试建议:**
- 超大 checkpoint 被截断的测试
- checkpoint 截断后仍保留 `activeIntent` + `nextAction` 的断言

---

## 问题 8 (P2/MEDIUM): `MemoryStore.search()` 使用 LIKE 而非 FTS5

**证据:**
- `src/memory/MemoryStore.mjs:82-91`:
  ```js
  search(query, { category = null, limit = 10 } = {}) {
    let sql = 'SELECT * FROM memories WHERE content LIKE ?'
    const params = [`%${query}%`]
  ```
  虽然 FTS5 表已创建 (`memories_fts`)，`ftsSearch` 方法也存在 (L118-140)，但 `MemoryManager.search()` 调用的是 `this.store.search()` (LIKE)，不是 `this.store.ftsSearch()`。

**影响:** 大数据量时 LIKE 全表扫描性能差，FTS5 索引被浪费。

**修复建议:**
- `MemoryManager.search()` 改调 `store.ftsSearch()`
- LIKE 查询保留为 fallback (FTS5 不支持 LIKE 语法)

**测试建议:**
- `ftsSearch` 与 `search` 结果一致性测试
- 大数据量下 FTS5 性能基准测试

---

## 问题 9 (P2/MEDIUM): `TokenBudget` 类定义了但从未被 agent loop 使用

**证据:**
- `src/compact/tokenBudget.mjs` 导出 `TokenBudget` 类和 `parseTokenBudget` 函数
- `AgentLoop` 不引用 `tokenBudget.mjs`
- `compactEngine.mjs` 不引用 `tokenBudget.mjs`
- `TokenBudget.shouldContinue()` 和 `hasDiminishingReturns()` 未被任何调用方使用

**对比 Chovy Code:**
- Chovy Code 有 `preserveRecentBudget()` 动态计算保留预算，与模型和配置联动

**修复建议:**
- 将 `TokenBudget` 集成到 `AgentLoop.run()` 中，用于控制最大 turns
- 或标记为 dead code 并删除

**测试建议:**
- `TokenBudget` 耗尽时 agent loop 停止的测试

---

## 问题 10 (P2/MEDIUM): `contextWindows.mjs` 模型表硬编码，无运行时更新机制

**证据:**
- `src/compact/contextWindows.mjs:10-58` — 静态 `MODEL_CONTEXT_WINDOWS` 对象
- 无从 API 响应的 `model` 字段动态更新上下文窗口的机制
- `getContextWindowForModel()` 使用字符串 `includes` 模糊匹配，`MiniMax-M1` 会匹配不到（大小写不一致）

**对比 cc-haha:**
- cc-haha 有 `getContextWindowForModel(model, sdkBetas)` 支持 beta 特性动态覆盖
- cc-haha 有 `CHOVY_AUTO_COMPACT_WINDOW` 环境变量覆盖（当前项目也有但只在 `getEffectiveContextWindow` 中）

**修复建议:**
- 模型匹配改为大小写不敏感 (`toLowerCase()`)
- 增加 API 响应中的 context window 元数据解析
- 提供运行时注册机制添加新模型

**测试建议:**
- `MiniMax-M1` / `mimo-v2.5-pro` 等混合大小写模型的匹配测试
- 未知模型 fallback 到 `DEFAULT_CONTEXT_WINDOW` 的测试

---

## 问题 11 (P3/LOW): `compactEngine.buildCompactPrompt` 截断单条消息到 2000 chars

**证据:**
- `src/compact/compactEngine.mjs:39`:
  ```js
  return `${role}: ${content.slice(0, 2000)}`
  ```
  所有消息硬截断到 2000 字符，可能丢失关键上下文。

**对比 cc-haha:**
- cc-haha 不截断单条消息，而是在整个消息集超过 PTL 时按 API-round groups 丢弃最旧的

**修复建议:**
- 移除硬截断，改为按总 token 预算分配
- 或至少提供配置项

---

## 问题 12 (P3/LOW): `MemoryStore` 无 TTL/清理机制

**证据:**
- `MemoryStore` 只有 `delete(id)` 手动删除
- 无 TTL、无容量上限、无 LRU 淘汰
- `access_count` 记录了但未用于淘汰策略

**修复建议:**
- 增加 `pruneOldMemories(maxAge = 90 days)` 定期清理
- 或增加 `maxMemories` 配置，按 LRU 淘汰

**测试建议:**
- 超过 maxMemories 时最旧记忆被淘汰的测试

---

## 总结优先级矩阵

| 优先级 | 问题数 | 核心风险 |
|--------|--------|---------|
| P0 | 2 | Token 估算不一致导致压缩时机错误/截断过度 |
| P1 | 4 | 三套压缩器未整合、熔断器不可靠、checkpoint 不安全 |
| P2 | 4 | 搜索未用 FTS5、TokenBudget 未集成、模型表硬编码 |
| P3 | 2 | 消息截断、记忆无清理 |

**最关键的单一修复:** 统一 `estimateTokens` 实现，让所有模块使用同一估算器，这是所有后续修复的前提。[90m
  in:0 / out:0 / ctx:15%
[0m
