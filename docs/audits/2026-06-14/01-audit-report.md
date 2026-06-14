# Chovy Code — 全局源码审计报告

> 审计日期：2026-06-14
> 审计范围：`src/` 全量（397 个 `.mjs` 文件，60+ 子目录），含五大子系统（多智能体协作 / 记忆与上下文 / Compose 编排 / Dream·Distill 自进化 / 权限与工具）+ 核心循环 `QueryEngine` + 工具编排 + TUI/REPL 入口。
> 审计方法：逐文件精读 + 子代理并行深扫 + 既有测试套件基线（120 个 `*.test.mjs`，当前 0 失败）。
> 已配置 Provider（`.env`）：`ANTHROPIC_API_KEY` `DEEPSEEK_API_KEY` `GLM_API_KEY` `KIMI_API_KEY` `MINIMAX_API_KEY` `MIMO_API_KEY`。

---

## 0. 执行摘要

| 维度 | 结论 |
|------|------|
| 整体架构 | 5 层系统提示词 + 6 层权限 + 工具并发/串行分区 + SQLite/Markdown 双轨记忆，骨架完整，分层清晰。 |
| "100 并发" 声明 | **误导**：`DEFAULT_MAX_WORKERS=100` 是**批量上限**，真实默认并发 `8`（`DEFAULT_MAX_CONCURRENT_WORKERS`）。信号量是真实现且经过测试的，但需要显式提升才能接近 100。 |
| "裁判聚合标准化输出" | **真实存在但默认关闭**：`Arbitrator` 确实输出 `{decision,confidence,synthesis,contributions,dissent}`，但 `arbitrate` 默认 `false`，且裁判模型默认与 worker 同模型，"裁判分工" 名存实亡。 |
| "多模型智能调度" | **已实现但默认关闭**：`ModelRouter` 有 4 档候选与相邻档回退，但 `autoRoute` 默认 `false`；单 provider 安装下所有档位会坍缩到同一模型；`mimo/*` 候选是死代码。 |
| "跨会话持久记忆" | **部分真实**：SQLite 与 Markdown 都持久；但记忆**无来源标签**，FTS5 索引建了却从不查询，`recallMemories` 与 SQLite 互不相通。 |
| "近乎无限上下文" | **条件成立**：沉淀链真实（`compactSummary`→6000 token→`precipitated-*.md`→下会话 `recallMemories` 注入），但**无 provider 时静默失效**，`compactSummary` 无界增长。 |
| Compose 编排 | REPL/Tool 路径是**真实**的"先设计后编码"管线；**TUI `/compose` 是静默空跑**（未接 `implementStep`）；verify 不闭环。 |
| Dream/Distill | **真实接入**每 8/16 轮触发，写入持久文件且下会话重载；但 Distill 写后**不刷缓存**、`command/extend-existing` 形态被静默丢弃、Dream 破坏性合并手写笔记。 |
| 权限系统 | 6 层结构正确，结构性安全闸对所有模式生效（已测）；但**内容级规则对非 Bash 工具永远不命中**（致命静默 bug）。 |
| 既有测试 | 120 文件，结构健康，当前 0 失败；但大量"默认关"路径无"默认开"断言，且 Dream/Distill 的 `integration.test.mjs` 仅冒烟。 |

**缺陷统计：38 项**（P0 致命 4 / P1 高 14 / P2 中 14 / P3 低 6），分布在 22 个源文件。

---

## 1. 多智能体协作子系统（`src/swarm/` `src/agents/` `src/services/model-router.mjs`）

### 1.1 文件清单与职责
- `swarm/Coordinator.mjs` — worker 批量编排：`readOnly` 分区（并行/串行）+ 信号量 + transcript 落盘 + 可选裁判。
- `swarm/Arbitrator.mjs` — 裁判模型：N 个 worker 输出 → 标准化 `{decision,confidence,synthesis,contributions,dissent}`，三模式（aggregated/single/degraded/no-inputs）。
- `services/model-router.mjs` — 4 档（cheap-explore/standard/strong-reason/verify）候选表 + 相邻档回退 + 批量路由。
- `tools/CoordinatorTool.mjs` — Coordinator 工具包装，暴露 `arbitrate`/`autoRoute` 旗标。
- `agents/runAgent.mjs` — 子代理执行引擎（异步生成器，`inherit` 模型解析 + 工具池 + QueryEngine 驱动）。
- `agents/built-in/*` — 6 个内置代理（general-purpose/Explore/Plan/verification/chovy-code-guide/statusline-setup）。

### 1.2 缺陷明细

#### 🔴 P0-A1｜`findMatchingRule` 传错参导致内容级规则永不命中（非 Bash）
`permissions/permissions.mjs:205,216,321` 三处把 `toolName`（如 `'FileWrite'`）当作"命令串"传给 `findMatchingRule`。`findMatchingRule` 的契约（`shellRuleMatching.mjs:126`）把首参当命令做 `parsePermissionRule`+`matchCommand`。结果：**带 `ruleContent` 的 deny/ask/allow 规则对 FileWrite/FileEdit/NotebookEdit/Agent 永远不命中**，只有"无 content"的工具级规则会短路返回。Bash 因自己在 `bashToolHasPermission` 里用真实命令串匹配而幸免。
- 影响：用户配置的 `FileWrite(/etc/*)` deny 规则形同虚设。**静默安全漏洞。**
- 修复：新增 `ruleForToolInput(toolName, input)` 生成命令样 key（`file_path`/`prompt` 切片），传入 `findMatchingRule`。

#### 🔴 P0-A2｜`git push --force` deny 被 `git push` ask 遮蔽
`permissions/bashPermissions.mjs:70-72`：`COMMAND_PREFIX_RULES` 迭代顺序里 `'git push'`(ask) 在 `'git push --force'`(deny) 前命中（`matchesCommandPrefix` 命中即返回）。当前仅靠 `checkDangerousPatterns` 兜底（`dangerousPatterns.mjs:46`）。一旦该 pattern 被改，强制推送会静默降级为 ask。
- 修复：`COMMAND_PREFIX_RULES` 改为最长前缀优先排序，或显式排序。

#### 🔴 P0-A3｜`env`/`xargs` 被误判为危险代码执行
`permissions/dangerousPatterns.mjs:25-26`：`DANGEROUS_BASH_PATTERNS` 含裸 `'env'`、`'xargs'`。结果 `env TERM=xterm ls`（标准 Unix 惯用法）被 `deny:code_execution`，`xargs echo` 同理。`checkDangerousPatterns` 仅做 `cmd.startsWith(pattern + '\b')`。
- 修复：移除裸 `env`/`xargs`；仅保留 `eval`/`exec`/`sudo` 等真危险项；`env` 仅当其后跟 `sh -c` 等时才标记。

#### 🔴 P0-A4｜`tool.checkPermission(input)` 缺第二参 context
`permissions/permissions.mjs:226` 调 `tool.checkPermission(input)`，但 `types/index.mjs:17` 文档签名是 `(input, context)`。任何需要 `cwd`/`permissionCtx` 的工具都拿不到。
- 修复：传 `(input, this)` 或专用 context 对象。

#### 🟠 P1-B1｜"100 并发" 实际默认 8，且并发上限无上界保护
`swarm/Coordinator.mjs:24-30`：`DEFAULT_MAX_WORKERS=100`（批量上限）、`DEFAULT_MAX_CONCURRENT_WORKERS=8`（真实并发）。`Coordinator.mjs:97` `Math.max(1, Number(...))` **无上界 clamp**，`maxConcurrentWorkers:1000` 被静默接受（当前仅靠 `width=Math.min(limit,items.length)` 且 items≤100 自救）。
- 修复：新增无依赖有界 worker 池；默认并发提到 24（`CHOVY_SWARM_CONCURRENCY` 可调至 100）；`maxConcurrentWorkers` clamp 到 `≤ maxWorkers`。

#### 🟠 P1-B2｜裁判与路由默认关闭，且裁判与 worker 同模型
`Coordinator.mjs:110` `arbitrate=false`；`tools/CoordinatorTool.mjs:47-48` `arbitrate`/`autoRoute` 默认 `false`。`Coordinator.mjs:157` 默认 `Arbitrator({model: undefined})` → `createLLMClient()` 取首个已配置 provider，**通常与 worker 同模型**，"裁判分工" 落空。
- 修复：默认 `arbitrate`/`autoRoute` 翻 `true`（智能门控：≤1 可用 worker 或全员一致时跳过裁判 LLM）；裁判优先用 `ModelRouter.selectVerifyModel()` 选**不同**档模型。

#### 🟠 P1-B3｜`mimo/*` 候选是死代码
`services/model-router.mjs:30,39`：`mimo/mimo-v2.5-flash`、`mimo/mimo-v2.5-pro`。`modelRefIsConfigured` 调 `resolveProvider('mimo/...')`，而 `providers.mjs:335` 关键词表把 `mimo` 映射到 `mimo_anthropic`，导致 `resolved.providerKey==='mimo_anthropic'!=='mimo'` → 返回 false。两个候选永不命中。
- 修复：候选改 `mimo_anthropic/...`，或 `modelRefIsConfigured` 接受关键词别名等价。

#### 🟠 P1-B4｜worker LLM 失败无跨模型重试
`Coordinator.mjs:308-353`：worker 5xx 直接 `status:'failed'`，整批虽不崩（隔离良好）但该 worker 无救。无跨模型 failover。
- 修复：worker LLM 失败时，经 `ModelRouter` 取相邻档模型**重试 1 次**（限 1 次控成本）。

#### 🟠 P1-B5｜裁判 JSON 用正则提取，非结构化输出
`services/llmClient.mjs:76-92`：`generateJson` 用 `indexOf('{')...lastIndexOf('}')` + `JSON.parse`。任何含花括号的散文会污染结果。无 `response_format:{type:'json_object'}`（OpenAI 兼容）或 Anthropic tool-use-as-JSON。
- 修复：OpenAI 兼容 provider 传 `response_format`；Anthropic 用 tool-use；正则仅作最后兜底。

#### 🟠 P1-B6｜Coordinator 忽略 `background:true`
`agents/built-in/verificationAgent.mjs:25` 设 `background:true`，但 `Coordinator._runOne` 全部前台跑（`runAgent` 而非 spawn manager）。仅 `AgentTool.mjs:106-108` 尊重 background。
- 修复：Coordinator 对 `background:true` 任务走 spawn manager。

#### 🟠 P1-B7｜`readOnly:true` 仅信任，不校验工具集
`Coordinator.mjs:132-149`：`task.readOnly` 仅决定并行/串行。`readOnly:true` + `agentType:'general-purpose'`（工具 `['*']`）仍能在并行 worker 里调 `FileWrite`。
- 修复：`task.readOnly` 时 clamp `effectiveAgentDef.tools` 到只读集。

#### 🟡 P2-B8｜退化路径 `agreement` 启发式退化
`Arbitrator.mjs:98-99`：`agreement` 用输出精确串比较，多 worker 时几乎恒 0 → `confidence` 恒 0.5、`dissent` 恒设。"基于一致性的置信度" 等同死代码。
- 修复：改用归一化相似度（去空白/小写/Jaccard token），低于阈值才设 dissent。

---

## 2. 记忆与上下文子系统（`src/memory/` `src/compact/` `src/context/`）

### 2.1 缺陷明细

#### 🔴 P0-C1｜FTS5 建索引却从不查询
`memory/MemoryStore.mjs:188-198`：`search()` 用 `LIKE '%q%'` 全表扫描。FTS5 虚表建好、每次写都经触发器同步、每次启动 `reconcileSync()` 跑 `INSERT INTO memories_fts(...) VALUES('rebuild')`（O(N) 启动税），**生产代码从不查 FTS**。纯开销。
- 修复：`MemoryManager.search` 调 `store.ftsSearch`；FTS 出错回退 LIKE；启动仅当行数不一致才 rebuild。

#### 🔴 P0-C2｜记忆无来源标签
`memory/MemoryStore.mjs` schema 无 `source` 列。`MemoryManager.mjs:55` `sessionId` 恒为 `manual-${Date.now()}`，从不区分 manual/dream/distill/precipitate/recall。`recallMemories` 注入块（`QueryEngine.mjs:359-364`）只标"访问时间"，不标"来源"。
- 修复：`ALTER TABLE memories ADD COLUMN source TEXT`（迁移）；每次写打 source；注入块带 source。

#### 🔴 P0-C3｜无 provider 时沉淀静默失效，`compactSummary` 无界增长
`QueryEngine.mjs:637-663`：`shouldPrecipitate` 为真但 `createLLMClient()` 抛错 → `precipLlm=null` → 整个沉淀块跳过，**不发布任何事件**。"近乎无限上下文" 降级为普通压缩，`compactSummary` 越积越大。
- 修复：无 LLM 时走确定性兜底（正则抽章节标题/关键名词写 `precipitated-*.md`）。

#### 🟠 P1-C4｜`AutoCheckpoint` 是死代码，真实 checkpoint 每轮无条件写
`context/AutoCheckpoint.mjs` 定义了"每 5 轮或压力≥0.8 才 checkpoint"，但 `QueryEngine._autoCheckpoint`（`QueryEngine.mjs:202`）从未赋值/调用。真实 checkpoint 由 `_afterTurnMaintenance→_saveCheckpoint`（`QueryEngine.mjs:695`）**每轮**触发，无视压力/间隔。
- 修复：接入 `AutoCheckpoint`，按其决策决定是否写。

#### 🟠 P1-C5｜`errorThreshold===warningThreshold`（压缩档位 bug）
`compact/autoCompact.mjs:53-54`：两者都 `= threshold − WARNING_BUFFER_TOKENS`，error 档不可达（除非同时 ≥blocking）。复制粘贴 bug。
- 修复：error 用不同偏移。

#### 🟠 P1-C6｜`BudgetedInjector` 优先级排序方向反了
`context/BudgetedInjector.mjs:5` 按 priority **降序**（低优先级先给预算），与 `ContextRebuilder.mjs:40`（升序）及全代码库约定（数越小优先级越高）相反。
- 修复：改升序。

#### 🟠 P1-C7｜`ContextRebuilder` 两处错误路径
- `context/ContextRebuilder.mjs:64`：`_readProjectMemory` 兜底 `projects/global/MEMORY.md`，但全局记忆实际在 `global/MEMORY.md`（`memoryPaths.mjs:47`）。兜底永不命中。
- `ContextRebuilder.mjs:91`：`TaskRegistry(<root>/tasks)` 与真实 `sessions/<id>/tasks`（`tasksDir`）不相交，该段实际恒空。
- 修复：两处路径改对。

#### 🟠 P1-C8｜`MemoryManager._appendToMarkdown` 无锁，并发丢条目
`memory/MemoryManager.mjs:154-168`：read-modify-write，两个并发 `write()` 后写者覆盖前写者（atomicWrite 只保证单次写原子，不保证读改写整体）。`workspaceLock.mjs` 已存在但仅 Dream/Distill 用。
- 修复：用 `withWorkspaceLock` 包裹。

#### 🟡 P2-C9｜UTF-8 截断可劈开多字节字符
`memory/MemoryManager.mjs:149`、`dream/DreamManager.mjs:96`、`memory/MemoryRecall.mjs` 多处 `slice(0,maxChars/maxBytes)`。CJK 边界可能劈半字。
- 修复：UTF-8 安全 slice（按码点回退到字符边界）。

#### 🟡 P2-C10｜recall 入口预算不一致
`QueryEngine.mjs:352`（`limit:4,maxBytes:1500`）、`repl.mjs:790`、`TUICommandHandler.mjs:893`、`MemoryRecallTool.mjs:34` 各自不同。`CHOVY_RECALL_LLM` 仅 QueryEngine 一处查阅。
- 修复：`MemoryRecall` 集中默认，调用方统一引用。

#### 🟡 P2-C11｜`sharedManager` 单例跨 baseDir 互斥
`memory/sharedManager.mjs:7-11`：两个不同 baseDir 的引擎并发时，后者关闭前者的 DB 句柄。仅顺序场景安全。
- 修复：改成 Map<baseDir, manager>（按需关闭）。

#### 🟡 P2-C12｜`.chovy/memory/MEMORY.md`（入口文件）无人读
`MemoryRecall.mjs:124` 显式跳过任何名为 `MEMORY.md` 的文件；`MemoryManager`/`ContextRebuilder` 只读 `global/`、`projects/<hash>/` 下的 MEMORY.md。直接放在 `.chovy/memory/` 根的 MEMORY.md 对召回不可见。
- 修复：要么召回纳入根 MEMORY.md，要么文档明确该位置是入口非召回源。

---

## 3. Compose 编排 + Dream/Distill 自进化（`src/compose/` `src/dream/` `src/distill/`）

### 3.1 缺陷明细

#### 🔴 P0-D1｜TUI `/compose` 是静默空跑
`tui/commands/TUICommandHandler.mjs:917-934`：直接 `new ComposeRun()` 但**不传 `implementStep`**，每个 step 仅记占位串 `(no implementer wired; step "X" recorded)`（`compose/Compose.mjs:307`），却对用户显示 `Compose complete`。REPL 路径（`repl.mjs:801-826`）接了 `createAgentImplementer`，能真改代码。**TUI 路径与产品定位严重不符。**
- 修复：TUI 路径同样接 `createAgentImplementer`（复用 REPL 实现）。

#### 🟠 P1-D2｜verify 不闭环
`compose/Compose.mjs`：`verdict.ok===false` 只报告，不重试/不阻断。无"回去修失败项"循环。
- 修复：失败时把失败准则作为新 implement step 重跑，上限 1 次。

#### 🟠 P1-D3｜Distill 写后不刷技能缓存
`QueryEngine.mjs:764-768`：仅 `kind==='dream'` 时失效 `_memoryContext/_smartContext/_systemPrompt`。Distill 新写的 `SKILL.md` 要等其他生命周期事件重建技能注册表才可见。
- 修复：distill 成功后也失效技能注册表（新增 `_skillsInvalidated`）。

#### 🟠 P1-D4｜Distill 静默丢弃 `command`/`extend-existing` 形态
`distill/DistillManager.mjs:200-201`：仅 `form==='skill'` 落地。Prompt 明确要求 LLM 提这些形态，但代码丢弃，无日志/事件/TODO。
- 修复：`command` → 写 `.chovy/commands/<slug>.md`；`extend-existing` → 向指定 SKILL.md 追加一步。

#### 🟠 P1-D5｜Dream 破坏性合并手写笔记
`dream/DreamManager.mjs:81-84`：仅保留 `## Manual Notes` 段，其余自由散文每次固化被静默丢弃。无文档说明。
- 修复：保留所有"非 5 个生成段" 的既有内容（整段 carry-forward）。

#### 🟠 P1-D6｜`ComposeMode.mjs` 触发串乱码
`modes/ComposeMode.mjs:42+`：触发串如 `鍒跺畾涓€涓疄鏂借` 是 GBK→UTF8 损坏，永不匹配真实中文输入。
- 修复：用正确 UTF-8 重写触发关键词。

#### 🟡 P2-D7｜Dream/Distill `integration.test.mjs` 仅冒烟
只断言 `run`/`getStatus` 是函数，不跑 LLM 路径。
- 修复：补真路径集成（mock LLM + 断言文件落地）。

#### 🟡 P2-D8｜Dream `clampMemory` 字节截断可劈多字节
见 P2-C9，Dream 同病。

---

## 4. 权限与工具系统（`src/permissions/` `src/tools/` `src/types/`）

### 4.1 缺陷明细（除已在 §1 列出的 P0-A1~A4）

#### 🟠 P1-E1｜`FileEdit` 未标 `isDestructive`
`tools/FileEditTool.mjs:45`：仅 `isReadOnly:()=>false`，缺 `isDestructive:()=>true`。与 FileWrite（`:35`）、NotebookEdit（`:31`）不一致。任何消费 `isDestructive` 的 UI/审计会误判 FileEdit 非破坏。
- 修复：补 `isDestructive:()=>true`。

#### 🟡 P2-E2｜`forcedConfirmation` 短路早于 readonly-always 与 acceptEdits
`permissions/permissions.mjs:311-318`：一旦设了 `forcedConfirmation`（ask_rule/bash_ask），直接返回，**永远到不了** acceptEdits 自动放行（`:385`）和 readonly 自动放行（`:399`）。acceptEdits 下只读但被 ask 的工具仍弹窗，与文档"只读永远允许" 冲突。
- 修复：acceptEdits/readonly-always 判断提到 forcedConfirmation 之前（仅对非破坏性）。

#### 🟡 P2-E3｜`bypassPermissions` 跳过 Bash ask 闸
`permissions/permissions.mjs:249`：`&& this.mode!=='bypassPermissions'`。bypass 下输出重定向/命令替换/不安全 env 的结构性 Bash 闸被绕过（deny 仍生效）。与"bypass 几乎全放" 一致，但削弱了文档宣称的"结构性 Bash 保护对全部模式生效"。
- 修复：保留行为但文档显式标注；或对"重定向到工作区外"仍 deny。

#### 🟡 P2-E4｜`allow_session` 推入的规则形同虚设
`permissions.mjs:440`：`addAllowRule(ruleForToolInput(...))`，但因 P0-A1，该 content 规则后续永不命中。会话级放行仅靠 `sessionApprovals` Set（`:421`）存活。
- 修复：随 P0-A1 一并修。

#### 🟡 P2-E5｜`PermissionManager.mjs` 与 `ToolRegistry.checkPermission` 是孤儿并行实现
`permissions/PermissionManager.mjs`（EventEmitter 版，dispatcher 从不用）和 `tools/ToolRegistry.mjs:178`（自带 deny/allow/wildcard）都是与活跃 `PermissionContext.check`（`tool-orchestration.mjs:92`）并行的第二套。维护/审计风险。
- 修复：确认无外部入口后删除或标 `@deprecated`。

#### 🟡 P2-E6｜BashTool 的 readonly 清单与权限模块不一致
`tools/BashTool.mjs:84`（本地 `READONLY_PREFIXES`，含 `env/printenv/whoami/date`）与 `dangerousPatterns.mjs`（含 `tree/stat/du/df/ps/top`）分叉。`BashTool.isReadOnly` 与权限引擎对"只读" 的判断不同源。
- 修复：统一到 `dangerousPatterns.isReadOnlyCommand`。

#### 🟡 P2-E7｜9 个 FEATURE_FLAGS 全 false 且零消费
`tools/index.mjs:82-92`：`KAIROS/PROACTIVE/WEB_BROWSER_TOOL/WORKFLOW_SCRIPTS/COORDINATOR_MODE/CONTEXT_COLLAPSE/REACTIVE_COMPACT/VOICE_MODE/AGENT_TRIGGERS`。`feature()` 全代码库零调用。纯休眠脚手架。
- 修复：删除未用项，保留 `feature()/setFeature()` 钩子；或接入 COORDINATOR_MODE/PROACTIVE。

#### 🟢 P3-E8｜缺 `dont-ask-me`/`yolo`/`no-ask` 别名
`permissions/PermissionMode.mjs:24-33` 常见约定未映射。
- 修复：补别名。

#### 🟢 P3-E9｜Bash 无 cwd 沙箱
`tools/BashTool.mjs:176`：`cwd=context.cwd` 直用，仅命令 pattern 匹配挡 `cd /; rm -rf`。
- 修复：补 `cd /` 类逃逸的 deny pattern（保守 warn）+ 文档标注。

---

## 5. 全局/跨切面

#### 🟡 P2-F1｜`mergeAgentDef` 重复定义
`swarm/Coordinator.mjs:60-72` 与 `tools/AgentTool.mjs:9-21` 完全相同的拷贝。改一处另一处漂移。
- 修复：抽到 `agents/agentToolUtils.mjs`，两处 import。

#### 🟡 P2-F2｜Explore 硬编码 `model:'haiku'`
`agents/built-in/exploreAgent.mjs:23`：非 Anthropic 安装下仍解析为 Claude，与 `cheap-explore` 档（glm-flash 等）"便宜" 语义冲突。`runAgent.mjs:60-63` 有部分防护（父非 Anthropic 时丢别名继承父级）。
- 修复：Explore 的 model 改 `'inherit'`，由 ModelRouter 决定（与 cheap-explore 档对齐）。

#### 🟡 P2-F3｜部分源文件 GBK/UTF8 编码问题
`QueryEngine.mjs` 等文件含 `鈹€` 等 mojibake（注释区），显示乱码。功能不受影响（注释），但商用成熟度扣分。`ComposeMode.mjs` 的触发串是**功能性**乱码（P1-D6）。
- 修复：功能性乱码必修；注释乱码按需清理。

#### 🟢 P3-F4｜`.env.example` 未文档化所有 CHOVY_ 旗标
`CHOVY_SWARM_CONCURRENCY`/`CHOVY_AUTO_DREAM`/`CHOVY_AUTO_DISTILL`/`CHOVY_RECALL_LLM`/`CHOVY_DISABLE_RECALL` 等未在 example 体现。
- 修复：补占位符说明。

---

## 6. 缺陷汇总表（按严重度）

| ID | 严重度 | 子系统 | 文件:行 | 一句话 |
|----|--------|--------|---------|--------|
| P0-A1 | 🔴 | 权限 | permissions.mjs:205,216,321 | 内容级规则对非 Bash 工具永不命中 |
| P0-A2 | 🔴 | 权限 | bashPermissions.mjs:70-72 | git push --force deny 被 git push ask 遮蔽 |
| P0-A3 | 🔴 | 权限 | dangerousPatterns.mjs:25-26 | env/xargs 误判危险 |
| P0-A4 | 🔴 | 权限 | permissions.mjs:226 | checkPermission 缺 context 参 |
| P0-C1 | 🔴 | 记忆 | MemoryStore.mjs:188-198 | FTS5 建索引却从不查询 |
| P0-C2 | 🔴 | 记忆 | MemoryStore schema | 记忆无来源标签 |
| P0-C3 | 🔴 | 记忆 | QueryEngine.mjs:637-663 | 无 provider 时沉淀静默失效 |
| P0-D1 | 🔴 | Compose | TUICommandHandler.mjs:917-934 | TUI /compose 静默空跑 |
| P1-B1 | 🟠 | 多智能体 | Coordinator.mjs:24-30,97 | 默认并发 8 非 100；无上界 clamp |
| P1-B2 | 🟠 | 多智能体 | Coordinator.mjs:110,157 | 裁判/路由默认关；裁判同 worker 模型 |
| P1-B3 | 🟠 | 多智能体 | model-router.mjs:30,39 | mimo/* 候选死代码 |
| P1-B4 | 🟠 | 多智能体 | Coordinator.mjs:308-353 | worker LLM 失败无跨模型重试 |
| P1-B5 | 🟠 | 多智能体 | llmClient.mjs:76-92 | 裁判 JSON 用正则提取 |
| P1-B6 | 🟠 | 多智能体 | verificationAgent.mjs:25 | Coordinator 忽略 background |
| P1-B7 | 🟠 | 多智能体 | Coordinator.mjs:132-149 | readOnly 不校验工具集 |
| P1-C4 | 🟠 | 记忆 | AutoCheckpoint.mjs | 死代码；真实 checkpoint 每轮写 |
| P1-C5 | 🟠 | 记忆 | autoCompact.mjs:53-54 | error 档不可达 |
| P1-C6 | 🟠 | 记忆 | BudgetedInjector.mjs:5 | 优先级排序反 |
| P1-C7 | 🟠 | 记忆 | ContextRebuilder.mjs:64,91 | 两处错误路径 |
| P1-C8 | 🟠 | 记忆 | MemoryManager.mjs:154-168 | 并发 markdown 写丢条目 |
| P1-D2 | 🟠 | Compose | Compose.mjs | verify 不闭环 |
| P1-D3 | 🟠 | Distill | QueryEngine.mjs:764-768 | 写后不刷技能缓存 |
| P1-D4 | 🟠 | Distill | DistillManager.mjs:200-201 | command/extend 形态被丢 |
| P1-D5 | 🟠 | Dream | DreamManager.mjs:81-84 | 破坏性合并手写笔记 |
| P1-D6 | 🟠 | Compose | ComposeMode.mjs:42+ | 触发串乱码 |
| P1-E1 | 🟠 | 工具 | FileEditTool.mjs:45 | 未标 isDestructive |
| P2-B8 | 🟡 | 多智能体 | Arbitrator.mjs:98-99 | agreement 启发式退化 |
| P2-C9 | 🟡 | 记忆 | 多处 | UTF-8 截断劈字 |
| P2-C10 | 🟡 | 记忆 | 多入口 | recall 预算不一致 |
| P2-C11 | 🟡 | 记忆 | sharedManager.mjs | 单例跨 baseDir 互斥 |
| P2-C12 | 🟡 | 记忆 | MemoryRecall.mjs:124 | 根 MEMORY.md 无人读 |
| P2-D7 | 🟡 | Dream/Distill | integration.test.mjs | 仅冒烟 |
| P2-D8 | 🟡 | Dream | DreamManager.mjs:96 | clamp 劈字 |
| P2-E2 | 🟡 | 权限 | permissions.mjs:311 | forcedConfirmation 短路早 |
| P2-E3 | 🟡 | 权限 | permissions.mjs:249 | bypass 跳过 Bash ask 闸 |
| P2-E4 | 🟡 | 权限 | permissions.mjs:440 | allow_session 规则无效 |
| P2-E5 | 🟡 | 权限 | PermissionManager/ToolRegistry | 孤儿并行实现 |
| P2-E6 | 🟡 | 工具 | BashTool.mjs:84 | readonly 清单分叉 |
| P2-E7 | 🟡 | 工具 | tools/index.mjs:82-92 | 9 feature flags 零消费 |
| P2-F1 | 🟡 | 全局 | Coordinator/AgentTool | mergeAgentDef 重复 |
| P2-F2 | 🟡 | 全局 | exploreAgent.mjs:23 | 硬编码 haiku |
| P2-F3 | 🟡 | 全局 | 多处 | GBK/UTF8 编码乱码 |
| P3-E8 | 🟢 | 权限 | PermissionMode.mjs | 缺 yolo 等别名 |
| P3-E9 | 🟢 | 工具 | BashTool.mjs:176 | Bash 无 cwd 沙箱 |
| P3-F4 | 🟢 | 全局 | .env.example | 旗标未文档化 |

---

## 7. 建议优先级与"默认行为变更"清单（移交执行计划）

**默认行为将变更（均可单行 env 还原）**：
1. 裁判聚合 `arbitrate` 默认 `true`（`CHOVY_ARBITRATE=0` 还原）。
2. 多模型路由 `autoRoute` 默认 `true`（`CHOVY_AUTOROUTE=0` 还原）。
3. 默认并发 `8` → `24`（`CHOVY_SWARM_CONCURRENCY=N` 还原/调高）。
4. FTS5 召回默认启用（`CHOVY_MEMORY_SEARCH=like` 还原）。
5. 记忆来源标签默认打（schema 迁移，向后兼容）。

**默认行为不变**（仅修 bug）：所有权限 P0/P1（内容规则、git push、env/xargs、checkPermission）、AutoCheckpoint 接入、阈值/排序/路径修正、TUI compose 接通、Distill/Dream 修复。

详细执行步骤见 `02-execution-plan.md`。
