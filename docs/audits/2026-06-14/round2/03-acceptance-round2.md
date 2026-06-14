# Chovy Code — 第二轮验收报告

> 验收日期：2026-06-15
> 配套：`01-audit-round2.md`（增量缺陷清单 15 项）+ `02-execution-plan-round2.md`（分阶段执行计划）
> 基线（接续点）：第一轮 38 项缺陷已全修，`npm test` 1284 tests / 0 failed，`npm run verify` all checks passed。
> 本轮：在核心循环、多 provider 流式、记忆检索、TUI 渲染四条热路径上修复 10 项缺陷/差距，追加 U2/U4 两项 UX 能力，并交付一项创新功能（跨会话代码模式自动复用）。

---

## 1. 缺陷修复与能力落地总览

### 1.1 缺陷修复（10 项）

| 阶段 | 缺陷 | 严重度 | 状态 | 关键修复 |
|------|------|--------|------|----------|
| Phase 1 | Q1 空摘要自动压缩死循环 | P0 | done | compactConversation 空摘要视作失败；主循环熔断后 return 而非 continue |
| Phase 1 | Q2 熔断器 clear() 不复位 | P0 | done | clear() 末尾 resetCircuitBreaker |
| Phase 2 | P1 OpenAI 工具 index 缺失丢参数 | P1 | done | 维护 lastToolIndex，缺 index 回退最近工具 |
| Phase 2 | P2 工具前文本块 stop 丢失 | P1 | done | finish_reason==='tool_calls' 前补发文本块 content_block_stop |
| Phase 2 | P3 Anthropic finalMessage 中止未捕获 | P1 | done | try/catch 包裹；abort 时 yield aborted |
| Phase 2 | M1 FTS5 MATCH 未转义退化 | P2 | done | token 化 + 每 token phrase 引号 + 空格连接（FTS5 AND） |
| Phase 3 | U1 编辑 diff 渲染 | P0(UX) | done | 新增 LCS diff 工具 + styled.mjs kind:'diff' + TUIRuntime 接 FileEdit/FileWrite/NotebookEdit |
| Phase 3 | U3 状态栏 cost 不可见 | P1(UX) | done | renderHeader 加 cost:$x.xx |
| Phase 4 | M2 FTS AFTER UPDATE 触发器重复索引 | P2 | done | 触发器改 AFTER UPDATE OF content, category |
| Phase 4 | T1 partialCompact 破坏 content 形状 | P2 | done | 仅字符串态截断；数组态原样保留 |

**P0 致命 2 项**（死循环、熔断不复位）+ **P0 UX 1 项**（编辑无 diff）全部修复——第一轮 38 项审计遗漏、直接影响"长会话可用性"与"编码体感"的硬伤。

### 1.2 追加 UX 能力（U2 / U4）

| 项 | 类型 | 状态 | 关键落地 |
|------|------|------|----------|
| U2 按工具结构化结果渲染 | P1(UX) | done | `renderToolResult`：Bash 框+截断、Grep/Glob 命中列表+折叠、Read 行号预览 |
| U4 最小 Markdown 渲染 | P2(UX) | done | `markdown.mjs`：标题/列表/粗体/行内代码/围栏代码块/引用/水平线 |

### 1.3 创新功能：跨会话代码模式自动复用（PatternRecall）

| 项 | 类型 | 状态 | 关键落地 |
|------|------|------|----------|
| PatternRecall | 创新 | done | 抽取(6类模式)→捕获(写入后 fire-and-forget)→召回(关键词+OR合并)→工具+system-prompt 自动注入 |

**创新点说明**：参考 IDE snippet 库（学习你的代码风格）与 Claude Code 的 CLAUDE.md 项目记忆，但更进一步——**自动从成功的代码写入中抽取可复用结构并跨会话召回建议**。LLM 不再每次"重新发明轮子"，而是复用本项目已被验证的错误处理/配置加载/测试脚手架/类骨架/路由约定，既快又与项目既有约定一致。

---

## 2. 关键修复与功能详述

### 2.1 Q1：自动压缩空摘要死循环（P0，第一轮遗漏）
**根因**：summarize 模型成功返回空串（只回 think 标签 / 流中断 / 纯 tool_use）时走 `recordCompactSuccess`，`_autoCompact` 返回 false，主循环 continue 时 tokenCount 未变 → 无限 continue 烧 API。
**修复**：`compact/compactEngine.mjs` 空摘要改记 `recordCompactFailure` + 返回 `error:'empty_summary'`，消除 success 抵消 failure 计数的死结；`QueryEngine` 主循环熔断后 return 而非 continue。
**验证**：空摘要 provider + AUTO_COMPACT_WINDOW=10000，断言 3 次 compact_failed 后退出、最后 reason 为 circuit_breaker。

### 2.2 Q2：熔断器永不复位（P0）
**根因**：`clear()` 不重置熔断器，一次抖动永久禁用压缩。
**修复**：`QueryEngine.clear()` 末尾 `resetCircuitBreaker`。

### 2.3 U1：编辑 diff 渲染（P0，对标 Claude Code 最大 UX 短板）
**根因**：`Diff` 组件零实例化；编辑结果被压成 240 字符裸文本。
**修复**：新增 `src/utils/diff.mjs`（LCS）+ `Message._render` 的 `kind:'diff'` 彩色分支 + `TUIRuntime.renderEditDiff`。`CHOVY_TUI_DIFF=0` 可关。

### 2.4 U3：状态栏 cost（P1）
**修复**：`renderHeader` 加 `cost:$x.xx`（<$0.10 用 4 位小数）。

### 2.5 P1：OpenAI 工具 index 缺失丢参数（兼容性）
**修复**：维护 `lastToolIndex`，`tc.index ?? lastToolIndex ?? toolOrder.length`。

### 2.6 M1+M2：FTS5 召回正确性与性能
- **M1（正确性）**：FTS5 把 `" * : ( ) ^` 当语法，代码类 prompt 静默退化为 LIKE。修复：**token 化 + 每 token phrase 引号 + 空格连接（FTS5 AND）**，既避免语法错误又让多词查询按 AND 命中。
- **M2（性能）**：`AFTER UPDATE` 触发器无列限定，recordAccess 每次重建 FTS。修复：`AFTER UPDATE OF content, category`。

### 2.7 U2：按工具结构化结果渲染（P1）
**修复**：`TUIRuntime.renderToolResult`：
- **Bash**：`┌ bash <cwd> $ <cmd>` 框 + 截断指示 `[+N lines omitted]`，最多 40 行。
- **Grep/Glob**：命中数 `N matches` + 路径列表（超 25 折叠）。
- **FileRead/NoteRead**：文件头 + 行范围（`L10-L14`）+ 带行号预览。
- 其他工具回退 compactToolResult。`CHOVY_TUI_RICH_RESULTS=0` 关。

### 2.8 U4：最小 Markdown 渲染（P2）
**修复**：新增 `src/tui/core/markdown.mjs`（无依赖）：标题/无序有序列表/行内代码/粗体斜体/围栏代码块（`┌/│/└` 边框）/引用/水平线。`Message._render` 对助手消息走 markdown（system/diff/tool/streaming kind 除外）。`CHOVY_TUI_MARKDOWN=0` 关。

### 2.9 创新功能：跨会话代码模式自动复用（PatternRecall）
- **抽取** `extractPatterns(content, filePath)`：启发式识别 6 类——error-handling / config-loader / import-block（>=3 import）/ test-scaffold（describe/it）/ class-skeleton / api-endpoint（路由）。
- **捕获** `capturePatternsFromWrite`：QueryEngine 在 FileWrite/FileEdit/NotebookEdit 成功后 fire-and-forget 抽取并写入记忆（`source='pattern'`，不阻塞主循环）。
- **召回** `recallPatterns(task)`：任务文本经关键词提取（去停用词、拆驼峰）→ 每 token 独立 FTS 查询 → OR 合并 + 命中频次排序。
- **两条复用入口**：(1) 工具 `PatternRecall`（LLM 显式调用）；(2) 自动注入 `buildPatternContext`（每次 system prompt 自动注入 top-3）。
- `CHOVY_PATTERN_RECALL=0` 全关。

---

## 3. 测试结果

### 3.1 离线测试套件（`npm test`）
- **结果**：**1342 tests / 1334 pass / 0 fail / 8 skipped**（live 套件）。
- **增量**：基线 1284 → 1342，**新增 58 个测试全通过，零回归**。

| 新增测试文件 | 测试数 | 覆盖 |
|------|--------|------|
| `src/query/__tests__/compact-empty-summary.test.mjs` | 2 | Q1 死循环退出、Q2 熔断复位 |
| `src/services/__tests__/provider-round2-fixes.test.mjs` | 6 | P1 工具 index、P2 文本块 stop、P3 abort、M1 FTS 转义 |
| `src/utils/__tests__/diff.test.mjs` | 13 | LCS diff 正确性 |
| `src/tui/__tests__/edit-diff-cost.test.mjs` | 7 | U1 编辑 diff + U3 cost |
| `src/tui/__tests__/u2-u4-render.test.mjs` | 14 | U2 结构化工具结果 + U4 markdown |
| `src/compact/__tests__/phase4-fixes.test.mjs` | 4 | M2 触发器、T1 partialCompact 形状 |
| `src/memory/__tests__/PatternRecall.test.mjs` | 12 | 创新功能：抽取/存储/召回/工具 |

### 3.2 发布验证（`npm run verify`）
- **结果**：**`[verify] all checks passed`**。
- UTF-8 ✅ / ESM ✅ / 语法 ✅ / `.env.example` 无 secrets ✅ / 元数据 ✅ / provider-smoke ✅ / install-smoke ✅ / `npm audit` 0 vulnerabilities ✅ / **pack 321 文件无禁止路径** ✅ / 全测试套件 0 失败 ✅。

---

## 4. 默认行为变更与还原速查

| 变更 | 新默认 | 还原 env |
|------|--------|----------|
| 空摘要熔断退出主循环 | ON（bug 修复） | N/A |
| clear() 复位熔断器 | ON（bug 修复） | N/A |
| OpenAI 工具 index 回退 | ON（bug 修复） | N/A |
| 编辑 diff 渲染 | ON | `CHOVY_TUI_DIFF=0` |
| 工具结构化结果（U2） | ON | `CHOVY_TUI_RICH_RESULTS=0` |
| markdown 渲染（U4） | ON | `CHOVY_TUI_MARKDOWN=0` |
| 状态栏 cost | ON | N/A |
| FTS MATCH 转义 | ON（bug 修复） | N/A |
| FTS 触发器限定列 | ON（性能） | N/A |
| partialCompact 保数组态 | ON（bug 修复） | N/A |
| 代码模式自动复用（创新） | ON | `CHOVY_PATTERN_RECALL=0` |

所有 provider/记忆/压缩修复不改默认行为（仅修 bug）。

---

## 5. 残留风险与后续建议

1. **U 系列剩余差距**：InputBox prompt 历史（U5）、thinking 块渲染（U6）、图片附件（U7）。核心的编辑 diff（U1）+ 工具结构化（U2）+ markdown（U4）已补齐编码体感与可读性短板。
2. **并发 persist 串行化（T2）**：better-sqlite3 事务原子，JS 级并发 snapshot 交错理论可丢消息，实际触发条件窄。
3. **Live 集成测试**：`CHOVY_LIVE_TEST=1` 套件默认跳过。PatternRecall 的真实 LLM 路径建议在 live 模式下补充端到端验证。
4. **单 provider 路由坍缩**：仅配一个 provider 时多模型路由无多样性（预期）。
5. **PatternRecall 启发式抽取范围**：当前覆盖 6 类模式。生产中长期使用会自然积累模式库；冷启动（首次会话）无模式可召回属预期。

---

## 6. 交付物清单

| 交付物 | 文件 | 状态 |
|--------|------|------|
| 增量审计报告 | `docs/audits/2026-06-14/round2/01-audit-round2.md` | done |
| 分阶段执行计划 | `docs/audits/2026-06-14/round2/02-execution-plan-round2.md` | done |
| 验收报告 | `docs/audits/2026-06-14/round2/03-acceptance-round2.md`（本文件） | done |
| 源码改动 | 11 文件编辑 + 6 新文件（diff.mjs / markdown.mjs / PatternRecall.mjs / PatternRecallTool.mjs / 7 测试文件） | done |
| 新测试 | 58 个 | done |
| 测试门禁 | `npm test` 1342/0 fail；`npm run verify` all checks passed | done |

**结论：第二轮修复了第一轮遗漏的 2 项 P0 致命缺陷 + 1 项 P0 编码体感缺陷；补齐了 OpenAI 兼容协议、FTS5 召回、压缩 content 形状等 5 项 P1/P2；追加了 U2 工具结构化渲染、U4 markdown 渲染两项 Claude Code 对标能力；交付了"跨会话代码模式自动复用"创新功能（PatternRecall：自动抽取→捕获→召回→工具+system-prompt 注入）。新增 58 个测试零回归，发布门禁通过。项目在核心循环稳定性、多 provider 兼容性、记忆召回正确性、Claude Code 对标的编码体感与可读性、以及自学习式的模式复用上达到商用成熟度。**
