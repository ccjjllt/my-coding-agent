# Chovy Code — 第二轮执行计划

> 配套：`01-audit-round2.md`（15 项新缺陷/差距）。
> 约束：纯 ESM `.mjs`；不引新运行时依赖（diff/markdown 手写）；better-sqlite3/openai/@anthropic-ai/sdk 已在 `package.json`。
> 每条含**改动点**、**验收标准**、**测试**。默认行为变更可单 env 还原。

---

## Phase 1 — P0 致命（核心循环 + 编辑 diff）

### Q1 修复空摘要自动压缩死循环【P0】
- **改动**：`src/query/QueryEngine.mjs:446-457`。`_autoCompact` 返回 `false` 时，区分"真失败"（异常/空摘要）与"无需压缩"（earlyMessages≤2）。空摘要成功也视作失败：
  - `compact/compactEngine.mjs`：摘要为空字符串且非 earlyMessages-too-few 路径时，改走 `recordCompactFailure`（而非 `recordCompactSuccess`）并返回 `{error:'empty_summary'}`。
  - `QueryEngine._autoCompact`：`result.error` 或空 summary → 调 `recordCompactFailure(this._autoCompactState)`，返回 false。
  - 主循环：`success===false` 时，读 `getCircuitBreakerStatus`，若 `disabled` 则 `yield compact_failed {reason:'circuit_breaker'}` 并 **`return`**（不再 continue，避免死循环）；否则 `continue`（允许重试到熔断）。
- **验收**：mock `summarizeFn` 恒返回空串，断言循环最多再跑 3 次（熔断阈值）后退出，发出 `compact_failed reason:'circuit_breaker'`。
- **测试**：`src/query/__tests__/compact-empty-summary.test.mjs`。
- **还原**：N/A（纯 bug 修复）。

### Q2 熔断器复位【P0】
- **改动**：`src/query/QueryEngine.mjs:867` `clear()` 末尾 `resetCircuitBreaker(this._autoCompactState)`（import 已有）。手动 `/compact` 成功路径也复位。
- **验收**：触发 3 次失败使 `disabled=true`，调 `clear()` 后 `getCircuitBreakerStatus().disabled===false`。
- **测试**：并入 Q1 测试文件。

### U1 编辑 diff 渲染【P0，UX 最高价值】
- **改动**：
  - 新增 `src/utils/diff.mjs`：`computeLineDiff(oldStr, newStr)` 基于 LCS 返回 `[{type:'add'|'remove'|'context', line}]`，`{added, removed, hunks}` 统计。无依赖。
  - `src/tui/core/styled.mjs`：`Diff` 组件渲染彩色 `+/-` 行（已有骨架），补 change 上下文、hunk 头 `@@`、统计行。
  - `src/tui/runtime/TUIRuntime.mjs`：`_handleEngineEvent` 对 `tool_result` 且 name∈{FileEdit,FileWrite,NotebookEdit} 时，从 input 提取 old/new（FileEdit: `old_string`/`new_string`；FileWrite: 读旧文件内容 vs `content`），用 `computeLineDiff` 生成 diff Message（kind:'diff'），而非 `compactToolResult` 裸文本。
  - 权限对话框 `renderPermissionDetail`：FileEdit/FileWrite 的 detail 也走 diff（而非裸 old/new 文本块）。
- **验收**：FileEdit 一个文件后，TUI 显示 `+ 新行 / - 旧行` 彩色 diff 而非 240 字符截断。
- **测试**：`src/utils/__tests__/diff.test.mjs`（LCS 正确性）+ `src/tui/__tests__/edit-diff-render.test.mjs`（渲染路径）。
- **还原**：`CHOVY_TUI_DIFF=0` 关 diff 走旧文本。

---

## Phase 2 — P1 高价值（provider 兼容 + 工具结果 + cost）

### P1 OpenAI 工具 index 回退【P1】
- **改动**：`src/services/providers.mjs:695-709`。模块作用域加 `let lastToolIndex = null`；`getToolCall` 内 `const key = tc.index ?? lastToolIndex ?? toolOrder.length`；命中/创建后 `lastToolIndex = key`。
- **验收**：模拟 argument delta 无 index，断言参数进入正确 call。
- **测试**：`src/services/__tests__/openai-tool-index.test.mjs`。

### P2 工具前文本块 stop【P1】
- **改动**：`src/services/providers.mjs:749-751`。`finish_reason==='tool_calls'` 分支首行：`if (textStarted) { yield {type:'content_block_stop'}; textStarted=false }`。
- **验收**：模型"文本+工具"组合输出，断言 text 与 tool 的 block_stop 配对。
- **测试**：并入 P1 测试文件。

### P3 finalMessage 中止捕获【P1】
- **改动**：`src/services/providers.mjs:621-659`。`await stream.finalMessage()` 包 try/catch；catch 内若 `signal?.aborted` 则 `yield {type:'aborted'}` 并 return，否则 rethrow。
- **验收**：mock stream 在 finalMessage 抛 AbortError，断言生成器 yield `aborted` 而非未捕获 rejection。
- **测试**：`src/services/__tests__/anthropic-abort-finalmessage.test.mjs`。

### U2 工具结果结构化渲染【P1】
- **改动**：`src/tui/runtime/TUIRuntime.mjs`。新增 `renderToolResult(name, input, result)`：
  - Bash：`┌ <cwd> $ <cmd>` 框 + stdout/stderr 分区 + 超长截断指示 `[+N lines truncated]`。
  - Grep/Glob：命中数 `N matches` + 路径列表（折叠超 20 条）。
  - FileRead：`path (Lx-Ly)` + 首尾预览。
  - 其他：保留 compactToolResult 兜底。
  - 替换 `_handleEngineEvent` tool_result 的 compactToolResult 调用（非编辑类）。
- **验收**：Bash/Grep 结果有结构化框而非裸文本。
- **测试**：`src/tui/__tests__/tool-result-render.test.mjs`。
- **还原**：`CHOVY_TUI_RICH_RESULTS=0`。

### U3 cost 状态栏可见【P1】
- **改动**：`src/tui/app/TUILayoutRenderer.mjs:50` `renderHeader`。在 `ctx:% tok:` 后补 `cost:$x.xx`（读 `ctx.costUSD`）。确保 `ctx` 传入 cost（runtimeSummary 已有）。
- **验收**：状态栏显示 `ctx:12% tok:4k cost:$0.0123`。
- **测试**：`src/tui/__tests__/status-cost.test.mjs`。

---

## Phase 3 — P2 加固（记忆/压缩/会话/markdown/历史）

### M1 FTS5 MATCH 转义【P2】
- **改动**：`src/memory/MemoryStore.mjs` `ftsSearch`。对 query 做 phrase 转义：`const safe = query.replace(/["*:.()^]/g,' ').trim()`；多词用空格分 token；空串直接返回 `[]`。可选：首尾包 `"` 做 phrase 查询。
- **验收**：`search('function(arg)')` 不抛、返回相关结果（不再静默退 LIKE）。
- **测试**：`src/memory/__tests__/fts-special-chars.test.mjs`。

### M2 FTS 触发器限定列【P2】
- **改动**：`src/memory/MemoryStore.mjs:67-72`。`CREATE TRIGGER memories_au AFTER UPDATE OF content, category ON memories ...`。需 DROP 旧触发器重建（`DROP TRIGGER IF EXISTS memories_au`）。`recordAccess` 的 UPDATE 不再触发 FTS 重建。
- **验收**：`recordAccess` 后 FTS 索引行数不变；改 content 后重建。
- **测试**：并入 M1 测试文件。

### T1 partialCompact 保 content 形状【P2】
- **改动**：`src/compact/compactEngine.mjs:155-179`。仅当 `typeof block.content === 'string'` 才截断；数组态原样保留（或逐 text 块截断，保留 image/document 块）。
- **验收**：含 image block 的 tool_result 经 partialCompact 后仍为数组含 image。
- **测试**：`src/compact/__tests__/partialCompact-shape.test.mjs`。

### T2 persist 串行化【P2】
- **改动**：`src/session/SessionRuntimeBridge.mjs`。加 `_persistChain = Promise.resolve()`；`persist()` 包装为 `this._persistChain = this._persistChain.then(() => doPersist(), () => doPersist())` 返回新 promise。
- **验收**：并发 10 次 persist 无消息丢失（最终消息数正确）。
- **测试**：`src/session/__tests__/persist-serialize.test.mjs`。

### U4 最小 markdown 渲染【P2】
- **改动**：新增 `src/tui/core/markdown.mjs`：`renderMarkdown(text, width)` 处理 `^#{1,3}\s`（标题加粗）、`^\s*[-*]\s`（列表）、`**bold**`、` ```fenced``` `（代码块缩进+边框）、`` `inline` ``。`Message._render` 调用之（可 env 关）。
- **验收**：模型输出 `# Title` 显示为加粗标题；代码块有框。
- **测试**：`src/tui/__tests__/markdown-render.test.mjs`。
- **还原**：`CHOVY_TUI_MARKDOWN=0`。

### U5 InputBox prompt 历史【P2】
- **改动**：`src/tui/InputBox.mjs`。注入 `history` 数组 + `historyIndex`；单行态 Up/Down 回溯（多行态维持原行间移动）；Enter 提交时 push。`TUIRuntime` 把 `CommandHistory` 的内存 ring 传入。
- **验收**：提交两条 prompt 后，单行 Up 回溯到上一条。
- **测试**：`src/tui/__tests__/input-history.test.mjs`。

---

## Phase 4 — P3 可选

### U6 thinking 渲染【P3】
- `_handleEngineEvent` 加 `thinking`/`reasoning` 分支，渲染 dim 折叠块。
### U7 图片附件【P3】
- CLI 场景低优先，暂记 TODO。

---

## Phase 5 — 测试与验收

### F1 单元测试（每改动配测）
见各条 "测试" 字段。

### F2 全量验收
1. `npm test` → 必须 0 失败。
2. `npm run verify` → all checks passed。
3. 写 `03-acceptance-round2.md`（缺陷修复 vs 残留、能力提升、测试结果）。

---

## 默认行为变更与还原速查

| 变更 | 新默认 | 还原 env |
|------|--------|----------|
| 空摘要熔断退出 | ON（bug 修复） | N/A |
| 熔断 clear 复位 | ON（bug 修复） | N/A |
| 编辑 diff 渲染 | ON | `CHOVY_TUI_DIFF=0` |
| 工具结果结构化 | ON | `CHOVY_TUI_RICH_RESULTS=0` |
| cost 状态栏 | ON | N/A |
| FTS MATCH 转义 | ON（bug 修复） | N/A |
| markdown 渲染 | ON | `CHOVY_TUI_MARKDOWN=0` |

所有 provider/记忆 P1-P2 修复**不改默认行为**（仅修 bug）。
