# Chovy Code — 第二轮深度审计（增量缺陷与差距）

> 审计日期：2026-06-14（接续第一轮 38 项缺陷修复之后）
> 基线：`npm test` 1284 tests / 0 failed；`npm run verify` all checks passed。
> 审计方法：逐文件精读核心热路径 + 子代理并行对照 cc-haha（Claude Code 参考实现）+ 缺陷验证。
> 本文聚焦**第一轮未覆盖的新缺陷**与**对标 Claude Code 的能力/UX 差距**，不重复已修项。

---

## 0. 执行摘要

第一轮修复了 38 项缺陷并落地四大核心能力，离线测试 0 失败，发布门禁通过。本轮在**核心循环（QueryEngine）、多 provider 流式、记忆检索、TUI 渲染**四条热路径上发现 **15 项新缺陷/差距**：

- **P0 致命 2 项**：自动压缩空摘要死循环（会持续烧 API 直到 maxTurns）、断路器永不复位。
- **P1 高危 5 项**：OpenAI 兼容协议工具调用 index 缺失导致参数丢失、Anthropic 流终止后 `finalMessage()` 未捕获、TUI 无 diff 渲染、工具结果被截断成裸文本、Bash 输出无框直灌。
- **P2 中危 6 项**：FTS5 MATCH 未做语法转义导致常见标点 prompt 静默退化为 LIKE、FTS AFTER UPDATE 触发器在 recordAccess 上重复索引、`partialCompact` 破坏 tool_result content 形状、并发 persist 无串行化、InputBox 无历史回溯、cost 在状态栏不可见。
- **P3 低危 2 项**：thinking 块不渲染、图片附件不渲染。

**对标 Claude Code 的最大 UX 短板**（按商业价值排序）：① 编辑 diff 渲染 ② 工具结果结构化渲染 ③ markdown/代码高亮 ④ 状态栏成本可见。其中 ①② 是"编码体感"的决定性差距。

---

## 1. 核心循环（`src/query/QueryEngine.mjs`）

### 🔴 P0-Q1｜自动压缩空摘要导致死循环
**位置**：`QueryEngine.mjs:446-457` + `compact/compactEngine.mjs:94-115`。

`compactConversation` 在 `summarizeFn` **成功返回但摘要为空字符串**时（如模型只输出 `<think>` 标签、流被中断、模型只回 tool_use 无文本），走的是 `recordCompactSuccess`（`:103`）路径并返回 `{summary:''}`。`_autoCompact`（`:628`）因 `!String(result.summary).trim()` 返回 `false`。回到 `submitMessage` 主循环（`:454-457`）：

```js
} else {
  yield { type: 'compact_failed', data: {} }
}
continue   // ← tokenCount 未变，shouldAutoCompact 仍为 true → 无限 continue
```

**影响**：上下文接近满且摘要模型返回空时，引擎陷入死循环，持续发出 `compact_start/compact_failed` 事件并反复调用 API 直到 `maxTurns`，账单与延迟双爆炸。这是第一轮 38 项审计**遗漏的唯一 P0**。

**修复**：空摘要成功也视作失败，调 `recordCompactFailure`；连续空摘要触发熔断后退出主循环（yield `compact_failed` 并 `return`，而非 `continue`）。

### 🔴 P0-Q2｜熔断器一旦禁用永不复位
**位置**：`QueryEngine.mjs:867` `clear()` + `autoCompact.mjs:142-171`。

`compactConversation` 抛错 3 次 → `circuitBreaker.disabled=true`。但 `clear()`（清空会话）**不重置** `_autoCompactState`，`/compact` 手动成功也不调 `resetCircuitBreaker`。引擎对象存活期间永久无法自动压缩。

**影响**：单次压缩服务抖动 3 次后，该引擎实例的自动压缩能力永久丧失，长会话上下文管理失效。

**修复**：`clear()` 末尾 `resetCircuitBreaker(this._autoCompactState)`；手动 `/compact` 成功后也复位。

---

## 2. 多 Provider 流式（`src/services/providers.mjs`）

### 🟠 P1-P1｜OpenAI 兼容协议工具调用缺 index 时参数丢失
**位置**：`providers.mjs:695-709`。

```js
const key = tc.index ?? toolOrder.length
```

部分 OpenAI 兼容网关（GLM/Kimi/MiniMax 某些版本）首 delta 带 `index`+`function.name`，后续 argument delta **不带 index**。此时 `tc.index ?? toolOrder.length` 落到 `toolOrder.length`（新条目），参数被写进一个无 name 的幻影 call，finish 时被 `if (!call.name) continue`（`:753`）丢弃，**真实工具调用收到空参数 `{}`**。

**影响**：并行工具调用在这些网关下静默失败（工具拿到空输入），是兼容性 P1。

**修复**：维护 `lastToolIndex`，`tc.index ?? lastToolIndex ?? toolOrder.length`。

### 🟠 P1-P2｜`finish_reason==='tool_calls'` 前的文本块未发 stop
**位置**：`providers.mjs:749-751`。

工具调用收尾分支只对工具项发 `content_block_stop`（`:761`），若模型在工具前输出了可见文本（`textStarted=true`），文本块的 stop 事件丢失。功能上文本仍经 `currentText` 捕获，但下游按 start/stop 配对的渲染器（如未来 diff/markdown 渲染）会失配。

**修复**：`:750` 前补 `if (textStarted) { yield {type:'content_block_stop'}; textStarted=false }`。

### 🟠 P1-P3｜Anthropic 流 `finalMessage()` 在中止后未捕获
**位置**：`providers.mjs:621-659`。

`for await` 正常结束后 `await stream.finalMessage()`（`:658`）无 try/catch。若用户/超时信号恰在流末尾触发，`finalMessage()` 可挂起或抛未捕获 rejection，在非 TUI 调用方（子代理、Coordinator）路径上逃逸为 unhandled rejection。

**修复**：try/catch 包裹；abort 时 yield `aborted` 并 return。

---

## 3. 记忆检索（`src/memory/MemoryStore.mjs`）

### 🟡 P2-M1｜FTS5 MATCH 未转义，常见标点 prompt 静默退化为 LIKE
**位置**：`MemoryStore.mjs:202-221` + `ftsSearch`。

用户 prompt 含 `"`、`*`、`:`、`(`（如 `function(arg)`、`"quoted"`、`path/to:file`）时，FTS5 把它们当操作符抛 syntax error，`search()` 的 `catch`（`:208`）静默回退 LIKE `%query%`——**丢掉 FTS 相关性排序且无任何日志**。代码类 prompt 几乎必含这些字符，等于 FTS 对编程场景名存实亡。

**修复**：MATCH 前做 phrase 转义（`'"' + query.replace(/"/g,'""') + '"'`）；对超长/多词查询做 token 化 + AND/OR。

### 🟡 P2-M2｜FTS AFTER UPDATE 触发器在 recordAccess 上重复索引
**位置**：`MemoryStore.mjs:67-72, 235-241`。

`recordAccess` 每 `UPDATE ... SET access_count+1`，触发器 `memories_au`（`AFTER UPDATE` 无列限定）对**未变更的 content** 跑 delete+insert 重建 FTS 索引。每次召回命中后都重复索引，长记忆库下是稳定 CPU/IO 税。

**修复**：触发器改 `AFTER UPDATE OF content ON memories`，仅内容真变才重建。

---

## 4. TUI 渲染与编码 UX（对标 Claude Code 最大短板）

### 🔴 P0-U1｜FileEdit/FileWrite 无 diff 渲染
**位置**：`tui/core/styled.mjs:293` 定义了 `Diff` 组件但**全代码库零实例化**；`TUIRuntime._handleEngineEvent` 的 `'tool_result'`（`~:485`）经 `compactToolResult()` 把结果 `JSON.stringify().slice(0,240)` 成裸文本。

Claude Code（cc-haha）在编辑/写文件时即时渲染彩色 hunk diff，是编码 agent 的核心体感。Chovy 当前把 FileEdit 结果压成 240 字符文本，用户**无法直观审查模型改了什么**。

**影响**：编码体验与 Claude Code 差距最大的单项。

**修复**：实现轻量 LCS diff（无新依赖），FileEdit/FileWrite/NotebookEdit 结果走专用渲染器输出 `+/-/ ` 行；权限对话框 `detail` 同走 diff。

### 🟠 P1-U2｜工具结果被截断成裸文本，无按工具结构化渲染
**位置**：`TUIRuntime.compactToolResult`（`~:100`）+ `_handleEngineEvent` tool_result（`~:485-494`）。

所有工具结果统一 `JSON.stringify(content).slice(0,240)` 推为 system Message。Bash 输出（`_handleShellIntent`）直接灌 verbatim。Grep/Glob/Read 结果无折叠、无计数、无路径高亮。长输出淹没屏幕。

**修复**：按工具类型注册渲染器：Bash 框 + 截断指示、Grep/Glob 命中数+路径列表、Read 行范围预览、FileEdit 走 diff。

### 🟠 P1-U3｜状态栏 cost 不可见
**位置**：`TUILayoutRenderer.renderHeader`（`:50`）显示 `ctx:% tok:` 但**无 cost**；`renderSidePanel`（`:58`，含 `cost $0.0000`）是**死代码从不被调用**。

成本被计算（`runtimeSummary.costUSD`、`/cost` 命令）但默认视图不可见。

**修复**：状态栏补 `cost $x.xx`；或激活既有 sidePanel。

### 🟡 P2-U4｜无 markdown / 代码块语法高亮
**位置**：`tui/core/styled.mjs:272` `Message._render` 仅 `wrapText`。

模型输出的 `# 标题`、`**粗体**`、` ``` 代码块 ` 原样显示为字面字符，与 Claude Code 的 Markdown+HighlightedCode 差距明显。

**修复**：最小 markdown 渲染（标题/列表/粗体/代码围栏）+ 轻量 token 高亮（关键字/字符串/注释着色，无新依赖或用 cli-highlight）。

### 🟡 P2-U5｜InputBox 无 prompt 历史回溯
**位置**：`tui/InputBox.mjs:238,246` Up/Down 仅在多行间移动光标；`CommandHistory`（`src/history/`）持久化了 prompt 但**未接 InputBox**。

**修复**：Up/Down 在单行态回溯历史 ring。

### 🟡 P2-U6｜thinking / reasoning 块不渲染
模型 thinking 内容被丢弃，无 `AssistantThinkingMessage` 等价物。

### 🟢 P3-U7｜无图片附件渲染（CLI 场景低优先）

---

## 5. 工具编排与会话持久化

### 🟡 P2-T1｜`partialCompact` 破坏 tool_result content 形状
**位置**：`compact/compactEngine.mjs:155-179`。

`tool_result.content` 可能是 Anthropic 规范的 content block 数组（含 image/document），`partialCompact` 用 `JSON.stringify(content)` 统一转字符串再截断，**数组形态丢失**。重放下游假设数组形态的代码静默丢图片/pdf。

**修复**：仅当 `typeof content === 'string'` 才截断；数组态原样保留或逐块截断。

### 🟡 P2-T2｜并发 persist 无串行化
**位置**：`session/SessionRuntimeBridge.mjs:55-76`。

`saveMessages` 的 delete+insert 事务虽原子，但两个 JS 级并发 `persist()`（如 auto-dream `void` promise 与用户轮 persist 交错，或 `close()` 与 `handleSubmit` 重叠）会各自用引擎 `messages` 快照 delete+insert，后完成者覆盖先完成者，**丢消息**。

**修复**：per-session persist promise 链串行化。

---

## 6. 缺陷汇总表（按严重度）

| ID | 严重度 | 子系统 | 位置 | 一句话 |
|----|--------|--------|------|--------|
| P0-Q1 | 🔴 | 核心循环 | QueryEngine.mjs:446-457 | 空摘要自动压缩死循环 |
| P0-Q2 | 🔴 | 核心循环 | QueryEngine.mjs:867 clear() | 熔断器永不复位 |
| P0-U1 | 🔴 | TUI | styled.mjs:293 + TUIRuntime | 编辑无 diff 渲染 |
| P1-P1 | 🟠 | Provider | providers.mjs:695-709 | OpenAI 工具 index 缺失丢参数 |
| P1-P2 | 🟠 | Provider | providers.mjs:749-751 | 工具前文本块 stop 丢失 |
| P1-P3 | 🟠 | Provider | providers.mjs:621-659 | finalMessage 中止未捕获 |
| P1-U2 | 🟠 | TUI | TUIRuntime.compactToolResult | 工具结果裸文本截断 |
| P1-U3 | 🟠 | TUI | TUILayoutRenderer | cost 状态栏不可见 |
| P2-M1 | 🟡 | 记忆 | MemoryStore search/ftsSearch | FTS MATCH 未转义退化 |
| P2-M2 | 🟡 | 记忆 | MemoryStore.mjs:67-72 | AFTER UPDATE 触发器重复索引 |
| P2-T1 | 🟡 | 压缩 | compactEngine.mjs:155-179 | partialCompact 破坏 content 形状 |
| P2-T2 | 🟡 | 会话 | SessionRuntimeBridge.mjs | 并发 persist 丢消息 |
| P2-U4 | 🟡 | TUI | styled.mjs Message | 无 markdown/高亮 |
| P2-U5 | 🟡 | TUI | InputBox.mjs | 无 prompt 历史 |
| P2-U6 | 🟡 | TUI | — | thinking 不渲染 |
| P3-U7 | 🟢 | TUI | — | 无图片附件渲染 |

---

## 7. 建议执行优先级

**Phase 1（P0，必须）**：Q1 死循环、Q2 熔断复位、U1 diff 渲染。
**Phase 2（P1，高价值）**：P1 工具 index、P2 文本块 stop、P3 finalMessage 捕获、U2 工具结果结构化、U3 cost 可见。
**Phase 3（P2，加固）**：M1 FTS 转义、M2 触发器优化、T1 content 形状、T2 persist 串行、U4 markdown、U5 历史。
**Phase 4（P3，可选）**：U6 thinking、U7 图片。

详细步骤见 `02-execution-plan-round2.md`。
