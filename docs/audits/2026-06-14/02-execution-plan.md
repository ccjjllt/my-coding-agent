# Chovy Code — 分阶段执行计划

> 配套：`01-audit-report.md`（缺陷清单）。本文件是可落地的逐条执行计划，每条含**改动点（文件:行）**、**验收标准**、**还原方式**。
> 用户已确认：**全量执行** / **激进默认（capability-first）** / **加 Live 集成测试**。
> 约束：纯 ESM `.mjs`；不引新运行时依赖（worker pool 与 UTF-8 slice 手写）；better-sqlite3/openai/@anthropic-ai/sdk 已在 `package.json`。

---

## Phase A — 关键正确性与安全（不改默认行为，仅修 bug）

### A1 修复 `findMatchingRule` 内容级规则永不命中【P0】
- **改动**：`src/permissions/permissions.mjs:205,216,321`。新增 `ruleForToolInput(toolName, input)`（在 `permissions.mjs` 顶部或 `PermissionRules.mjs`），按工具生成命令样 key：FileWrite/FileEdit/NotebookEdit→`input.file_path||input.path`；Agent→`input.prompt?.slice(0,50)`；Bash→`input.command`；其余→`toolName`。三处 `findMatchingRule(toolName, rules, toolName)` 改传 `ruleForToolInput(toolName, input)`。
- **验收**：新测试断言 `deny FileWrite(/etc/*)` 规则阻塞 `/etc/passwd`，放行 `/work/foo`。
- **还原**：N/A（纯 bug 修复）。

### A2 修复 `git push --force` 被 `git push` ask 遮蔽【P0】
- **改动**：`src/permissions/bashPermissions.mjs`。`COMMAND_PREFIX_RULES` 改为**最长前缀优先**（迭代前按 key 长度降序排），或 `matchesCommandPrefix` 命中后继续找更长匹配取最严。
- **验收**：`git push --force` 返回 `deny`（不靠 `dangerousPatterns` 兜底）；`git push origin main` 返回 `ask`。
- **还原**：N/A。

### A3 移除 `env`/`xargs` 误判【P0】
- **改动**：`src/permissions/dangerousPatterns.mjs:21-27`。从 `DANGEROUS_BASH_PATTERNS` 删裸 `'env'`、`'xargs'`。保留 `eval`/`exec`/`sudo`。新增更精确项：`env sh -c`、`env bash -c`（仅当 env 后跟 shell 解释器才标记）。
- **验收**：`env TERM=xterm ls` 允许；`env bash -c 'rm -rf /'` 仍 deny；`xargs rm` 由 `rm` 的危险模式拦截。
- **还原**：N/A。

### A4 `FileEdit` 标 `isDestructive`【P0，原 P1-E1，归入安全一致性】
- **改动**：`src/tools/FileEditTool.mjs:45` 加 `isDestructive: () => true`。
- **验收**：`FileEditTool.isDestructive()` 返回 `true`。
- **还原**：N/A。

### A5 `tool.checkPermission` 传 context【P0】
- **改动**：`src/permissions/permissions.mjs:226` `await tool.checkPermission(input)` → `await tool.checkPermission(input, context)`（`context` 即 `check` 的第二参，含 `cwd`/`permissionCtx`/`sessionId`）。
- **验收**：新测试用一个假工具的 `checkPermission(input, ctx)` 断言 `ctx.cwd` 可读。
- **还原**：N/A。

### A6 接入 `AutoCheckpoint`，停无条件每轮写【P1-C4】
- **改动**：`src/query/QueryEngine.mjs`。构造里 `this._autoCheckpoint = new AutoCheckpoint({ every: 5, pressureThreshold: 0.8 })`（`import { AutoCheckpoint } from '../context/AutoCheckpoint.mjs'`）。`_saveCheckpoint` 改为先 `if (!this._autoCheckpoint.shouldCheckpoint(turn, pressure)) return false`，再写。`getTokenUsage()` 提供压力。
- **验收**：第 1~4 轮不写 checkpoint；第 5 轮写；压力≥0.8 立即写。
- **还原**：`CHOVY_CHECKPOINT_EVERY=1`（每轮）。

### A7 修复 `errorThreshold===warningThreshold`【P1-C5】
- **改动**：`src/compact/autoCompact.mjs:53-54`。error 档用独立偏移（如 `threshold − ERROR_BUFFER_TOKENS`，`ERROR_BUFFER_TOKENS=BLOCKING_BUFFER` 的一半）。
- **验收**：构造 model 使 token 落在 warning 与 error 之间，断言 `level==='warning'`；越过 error 阈值断言 `level==='error'`。
- **还原**：N/A。

### A8 修复 `BudgetedInjector` 优先级排序【P1-C6】
- **改动**：`src/context/BudgetedInjector.mjs:5` 升序（`a.priority-b.priority`），与 `ContextRebuilder.mjs:40` 一致。
- **验收**：高优先级段先填满，低优先级被截断。
- **还原**：N/A。

### A9 修复 `ContextRebuilder` 两处错误路径【P1-C7】
- **改动**：`src/context/ContextRebuilder.mjs`：
  - `:64` `_readProjectMemory` 兜底改 `join(this.memoryRoot, 'global', 'MEMORY.md')`（去掉 `projects/`）。
  - `:91` `loadTaskProgress` 改用 `tasksDir(this.memoryRoot, this.sessionId)` 而非 `join(this.memoryRoot,'tasks')`（与 `TaskProgressManager` 一致）。
- **验收**：全局 MEMORY.md 在无项目记忆时被读到；任务进度从 `sessions/<id>/tasks` 读到。
- **还原**：N/A。

### A10 `maxConcurrentWorkers` clamp 到 `maxWorkers`【P1-B1 一半】
- **改动**：`src/swarm/Coordinator.mjs:97` `Math.max(1, Math.min(this.maxWorkers, Number(options.maxConcurrentWorkers || DEFAULT)))`。
- **验收**：`new Coordinator({maxConcurrentWorkers:1000})` 实际并发 ≤100。
- **还原**：N/A。

---

## Phase B — 多智能体协作生产化（能力 1；激进默认）

### B1 真实有界 worker 池 + 默认并发 24【P1-B1】
- **改动**：`src/swarm/Coordinator.mjs`。新增 `src/swarm/workerPool.mjs`（无依赖 `createPool({concurrency})`，`map(items, fn)` 语义，复用 `_runConcurrent` 思路但抽成模块）。`DEFAULT_MAX_CONCURRENT_WORKERS` 改 `Math.max(1, Number(env.CHOVY_SWARM_CONCURRENCY)||24)`。`_runConcurrent` 改调 `pool.map`。
- **验收**：50 个 mock worker 在并发 24 下，峰值在飞 ≤24；新测试断言。文档注明 100 是上限。
- **还原**：`CHOVY_SWARM_CONCURRENCY=8`。

### B2 裁判/路由默认开 + 智能门控【P1-B2】
- **改动**：
  - `src/swarm/Coordinator.mjs:110` `this.arbitrate = options.arbitrate !== false`（默认 true，`CHOVY_ARBITRATE=0` 或显式 `false` 关）。
  - `src/tools/CoordinatorTool.mjs:47-48` `arbitrate`/`autoRoute` 默认 `true`（读 `CHOVY_ARBITRATE`/`CHOVY_AUTOROUTE`）。
  - `src/swarm/Arbitrator.mjs`：`arbitrate` 入口加智能门控——若 `usable.length<=1` 走 single 快捷（已有）；新增"全员输出归一化后一致" 检测（去空白小写后精确相等，或 Jaccard≥0.95），一致则直接信 `mode:'consensus'` 不调 judge。
- **验收**：默认调用 `runTasks` 后 `lastArbitration` 非空；3 worker 全一致时不调 judge（事件 `arbitrator:consensus`）；分歧时调 judge。
- **还原**：`CHOVY_ARBITRATE=0`。

### B3 裁判模型与 worker 分离【P1-B2】
- **改动**：`src/swarm/Coordinator.mjs:155-160`。构造默认 Arbitrator 时 `model` 改为 `ModelRouter.selectVerifyModel()` 结果（非 null 时），`providerKey` 配套；为 null 时回退当前行为。import `ModelRouter`。
- **验收**：worker 用 standard 档时，judge 用 verify 档不同模型（多 provider 安装下）；单 provider 下两者同模型但 `mode` 仍记 `aggregated`。
- **还原**：N/A（自动回退）。

### B4 修复 `mimo/*` 死候选【P1-B3】
- **改动**：`src/services/model-router.mjs:30,39`。`mimo/mimo-v2.5-flash`→`mimo_anthropic/mimo-v2.5-flash`，`mimo/mimo-v2.5-pro`→`mimo_anthropic/mimo-v2.5-pro`（与 `providers.mjs` 的 `mimo_anthropic` providerKey 对齐）。验证 `PROVIDERS['mimo_anthropic']` 存在且 key env 名匹配。
- **验收**：仅配 `MIMO_API_KEY` 时，cheap-explore/standard 档命中 `mimo_anthropic/*`。
- **还原**：N/A。

### B5 worker 跨模型重试 1 次【P1-B4】
- **改动**：`src/swarm/Coordinator.mjs:350-353`（catch 块）。LLM 类失败（错误信息含 `status`/`5xx`/`ECONN`/`rate`/`timeout`，或 `agent_error` 且非 abort）时，经 `ModelRouter` 取相邻档模型，重跑该 task 1 次（`retried=true` 标记防无限）。仅在 `autoRoute` 开启时启用。
- **验收**：mock `_runAgent` 首次抛、第二次成功，断言最终 `status:'completed'` 且 `retried:true`；正常成功不重试。
- **还原**：`CHOVY_AUTOROUTE=0`。

### B6 裁判结构化 JSON【P1-B5】
- **改动**：`src/services/llmClient.mjs` `generateJson`：
  - OpenAI 兼容 provider：`response_format:{type:'json_object'}`（仅当 model 支持，try/catch）。
  - Anthropic：用 tool-use（`tools:[{name:'emit',input_schema:{...}}]`，`tool_choice:{type:'tool',name:'emit'}`）取结构化 JSON。
  - 正则提取仅作兜底。
- **验收**：mock 返回带花括号散文时，OpenAI 路径仍拿到合法 JSON（因 response_format 强制）；Anthropic 路径同。
- **还原**：N/A。

### B7 Coordinator 尊重 `background:true`【P1-B6】
- **改动**：`src/swarm/Coordinator.mjs:_runOne`。若 `task.background || agentDef.background`，经 `acquireSpawnManager`（已有，`AgentTool.mjs:106` 用）派发，收集结果。前台路径保持不变。
- **验收**：`verification` 任务（`background:true`）经 Coordinator 派发时走 spawn manager（测试注入 mock spawnManager 断言被调用）。
- **还原**：N/A。

### B8 `readOnly` 强制工具集 clamp【P1-B7】
- **改动**：`src/swarm/Coordinator.mjs:235-242`。`task.readOnly` 时，`effectiveAgentDef.tools` 若是 `['*']` 或含写工具，clamp 为只读白名单（FileRead/Glob/Grep/LSP/WebFetch/WebSearch/MemoryRead/MemoryRecall/NoteRead/TodoWrite/AskUserQuestion），并设 `disallowedTools` 含 FileWrite/FileEdit/NotebookEdit/Bash。
- **验收**：`{readOnly:true, agentType:'general-purpose'}` 的 task，其 worker 的 AgentDef.tools 不含 FileWrite。
- **还原**：N/A。

---

## Phase C — 记忆与无限上下文加固（能力 2；激进默认）

### C1 激活 FTS5 查询【P0-C1】
- **改动**：
  - `src/memory/MemoryStore.mjs`：`search()` 默认调 `ftsSearch`，`ftsSearch` 出错 catch 回退 `LIKE`。`reconcileSync()` 仅当 `SELECT count(*) FROM memories` ≠ `SELECT count(*) FROM memories_fts` 时才 `rebuild`。
  - `src/memory/MemoryManager.mjs:78` `search` 透传 `useFts` 选项（默认 true，`CHOVY_MEMORY_SEARCH=like` 关）。
- **验收**：插入含"认证"的记忆，`search('认证')` 命中；启动第二次不跑 rebuild（行数一致）；FTS 故障注入时回退 LIKE。
- **还原**：`CHOVY_MEMORY_SEARCH=like`。

### C2 记忆来源标签【P0-C2】
- **改动**：
  - `src/memory/MemoryStore.mjs` schema 加 `source TEXT` 列；`_migrateSchema` 用 `ALTER TABLE memories ADD COLUMN source TEXT`（try/catch 已存在列）。`create` 接受 `source`，默认 `'manual'`。`ftsSearch`/`search` 返回带 `source`。
  - `src/memory/MemoryManager.mjs:46` `write({..., source='manual'})` 透传。
  - Dream/Distill/precipitate 写 MemoryStore 时打各自 source。
  - `src/query/QueryEngine.mjs:359-364` 注入块带 `source`：`--- recalled: <file> (source=<type>, accessed <ISO>) ---`。
- **验收**：`write({...,source:'dream'})` 后 `search` 返回 `source:'dream'`；注入块含 `source=`。
- **还原**：N/A（列可空，向后兼容）。

### C3 无 LLM 时确定性沉淀【P0-C3】
- **改动**：`src/compact/hierarchicalCompact.mjs`。`precipitateToMemory`：`llm` 为 null 时走 `deterministicPrecipitate(compactSummary)`——正则抽 `^#{1,3}\s+(.+)$/m` 章节标题 + 每章首句，组 `{facts:[...], remaining:<截断>}`，写 `precipitated-<ts>.md`（frontmatter `source:'precipitate-deterministic'`）。
- **验收**：`precipitateToMemory({llm:null, ...})` 仍 `precipitated:true` 且写出文件。
- **还原**：N/A。

### C4 `MemoryManager._appendToMarkdown` 加锁【P1-C8】
- **改动**：`src/memory/MemoryManager.mjs:154`。用 `withWorkspaceLock`（`import { withWorkspaceLock } from './workspaceLock.mjs'`）包 read-modify-write，锁 key 用文件目录。
- **验收**：10 并发 `write({scope:'global'})` 全部出现在 MEMORY.md（无丢失）。
- **还原**：N/A。

### C5 UTF-8 安全截断【P2-C9/D8】
- **改动**：新增 `src/utils/utf8slice.mjs`（`sliceUtf8(str, maxChars)`、`sliceUtf8Bytes(str, maxBytes)`，按码点回退到字符边界）。替换 `memory/MemoryManager.mjs:149`、`dream/DreamManager.mjs:96`、`memory/MemoryRecall.mjs` 的 `slice`。
- **验收**：`sliceUtf8('你好世界', 3)` 返回 `'你好'`（不劈字）；byte 版同。
- **还原**：N/A。

### C6 recall 预算统一【P2-C10】
- **改动**：`src/memory/MemoryRecall.mjs` 导出 `DEFAULT_RECALL_OPTIONS = {limit:5, maxBytes:2000}`。`QueryEngine.mjs:352`、`repl.mjs:790`、`TUICommandHandler.mjs:893`、`MemoryRecallTool.mjs:34` 统一引用（个别可覆盖）。`CHOVY_RECALL_LLM` 检查抽到 `MemoryRecall.shouldUseLlm(llm)`。
- **验收**：四处调用默认 limit/maxBytes 一致。
- **还原**：N/A。

---

## Phase D — Compose + Dream/Distill（能力 3 & 4；激进默认）

### D1 TUI `/compose` 接通 implementStep【P0-D1】
- **改动**：`src/tui/commands/TUICommandHandler.mjs:917-934`。仿 `src/services/repl.mjs:801-826`，用 `createAgentImplementer({ providerKey, provider, model, permissionCtx, cwd, runtimeConfig, agentLoaderFactory })` 传给 `compose()`/`ComposeRun`。import `createAgentImplementer` from `../../compose/Compose.mjs`。
- **验收**：TUI `/compose 写一个 hello.js` 后文件真实存在（集成测试用 mock runAgentSync）。
- **还原**：N/A。

### D2 verify 闭环（失败重试 1 次）【P1-D2】
- **改动**：`src/compose/Compose.mjs`。verify 阶段后，若 `verdict.ok===false && !retried`，把失败准则拼成新 implement step 重跑（`retried=true`），再 verify 一次。最终 verdict 含 `retried` 标志。
- **验收**：mock verify 首次 false 第二次 true，断言执行了 2 次 implement 且最终 `verdict.ok:true`。
- **还原**：N/A。

### D3 Distill 写后刷技能缓存【P1-D3】
- **改动**：`src/query/QueryEngine.mjs:764-768`。`kind==='distill' && result?.success` 时也失效 `_skillsCache`（新增字段）+ 重新加载技能目录。需暴露 `reloadSkills()` 或置脏标记让下次 `loadSkillsFromDir` 重读。
- **验收**：distill 成功后下一轮 `getSkills()` 含新 SKILL.md。
- **还原**：N/A。

### D4 Distill 实现 command/extend-existing 形态【P1-D4】
- **改动**：`src/distill/DistillManager.mjs:200-201`。
  - `form==='command'`：写 `.chovy/commands/<slug>.md`（frontmatter + 触发说明 + body）。
  - `form==='extend-existing'`：找到 `item.extends` 指定的 SKILL.md，向其 steps 段追加 `item.step`（不存在则记 skip 事件）。
  - `form==='skill'`：保持现状。
- **验收**：三种 form 各跑一次，分别断言 commands/SKILL.md/追加落盘。
- **还原**：N/A。

### D5 Dream 保留所有非生成段手写笔记【P1-D5】
- **改动**：`src/dream/DreamManager.mjs:81-84`。`renderMemory` 时，除 5 个生成段（rules/architecture/knowledge/patterns/gotchas）外，**carry-forward 既有 MEMORY.md 的全部其他段落**（按 `^## ` 切段，凡标题不在生成段名表则原样保留）。
- **验收**：既有 MEMORY.md 含 `## 我的笔记` 自定义段，dream 后该段仍在。
- **还原**：N/A。

### D6 修复 `ComposeMode.mjs` 触发串乱码【P1-D6】
- **改动**：`src/modes/ComposeMode.mjs`。重写所有触发关键词为正确 UTF-8 中文（"制定一个实施计划"、"设计一个方案"等）。逐条对照各 skill 的语义重写。
- **验收**：`mode.match('制定实施计划')` 命中对应 skill；`mode.match('鍒跺畾')` 不再出现。
- **还原**：N/A。

---

## Phase E — 全局加固（死代码/一致性/健壮性）

### E1 清理孤儿并行权限实现【P2-E5】
- **改动**：确认 `permissions/PermissionManager.mjs` 与 `tools/ToolRegistry.mjs:checkPermission` 无活跃入口（grep 调用方）。无则标 `@deprecated` 头注释并文档说明；保留导出兼容。若有入口则保留。
- **验收**：grep 确认 `PermissionManager` 仅被自身测试与 `index.mjs` 导出引用；`ToolRegistry.execute` 路径无生产调用。
- **还原**：N/A。

### E2 抽公共 `mergeAgentDef`【P2-F1】
- **改动**：`src/agents/agentToolUtils.mjs` 导出 `mergeAgentDef`。`swarm/Coordinator.mjs:60-72` 与 `tools/AgentTool.mjs:9-21` 改 import。
- **验收**：两处行为不变；测试不变。
- **还原**：N/A。

### E3 Feature flags 清理【P2-E7】
- **改动**：`src/tools/index.mjs:82-92`。删除 `KAIROS/PROACTIVE/WEB_BROWSER_TOOL/WORKFLOW_SCRIPTS/COORDINATOR_MODE/CONTEXT_COLLAPSE/REACTIVE_COMPACT/VOICE_MODE/AGENT_TRIGGERS` 9 个无消费项；保留 `FEATURE_FLAGS={}`、`feature()`/`setFeature()` 钩子（供未来用）。
- **验收**：`feature('anything')` 返回 false；无 import 报错。
- **还原**：N/A。

### E4 补权限模式别名【P3-E8】
- **改动**：`src/permissions/PermissionMode.mjs:24-33`。`yolo`/`no-ask`/`dont-ask-me`→`bypassPermissions` 或 `dontAsk`（按语义：yolo=bypass，dont-ask-me/no-ask=dontAsk）。测试。
- **验收**：`permissionModeFromString('yolo')==='bypassPermissions'`。
- **还原**：N/A。

### E5 Bash cwd 逃逸警告【P3-E9】
- **改动**：`src/permissions/dangerousPatterns.mjs` 加 `cd /`、`cd ..`（仅当目标逃出 workspace，保守**warn**，由 `bashPermissions` 转 ask）。文档注释明确 Bash 无 cwd 沙箱。
- **验收**：`cd /etc` 在非 /etc workspace 下返回 ask（warn）。
- **还原**：N/A。

### E6 `.env.example` 文档化旗标【P3-F4】
- **改动**：`.env.example` 补占位说明：`CHOVY_SWARM_CONCURRENCY=`、`CHOVY_ARBITRATE=`、`CHOVY_AUTOROUTE=`、`CHOVY_AUTO_DREAM=`、`CHOVY_AUTO_DISTILL=`、`CHOVY_RECALL_LLM=`、`CHOVY_DISABLE_RECALL=`、`CHOVY_MEMORY_SEARCH=`、`CHOVY_LIVE_TEST=`。仅占位，无真值。
- **验收**：`npm run verify` 的 `.env.example` secrets 检查通过。
- **还原**：N/A。

---

## Phase F — 测试与验收（交付物 3 & 4）

### F1 单元测试（每条改动配测）
- `src/permissions/__tests__/content-rules.test.mjs`（A1）
- `src/permissions/__tests__/bash-prefix-order.test.mjs`（A2）
- `src/permissions/__tests__/env-xargs.test.mjs`（A3）
- `src/tools/__tests__/fileEdit-destructive.test.mjs`（A4）
- `src/compact/__tests__/autoCompact-thresholds.test.mjs`（A7）
- `src/context/__tests__/BudgetedInjector-sort.test.mjs`（A8）
- `src/context/__tests__/ContextRebuilder-paths.test.mjs`（A9）
- `src/swarm/__tests__/workerPool.test.mjs`（B1）
- `src/swarm/__tests__/arbitrate-default.test.mjs`（B2/B3）
- `src/swarm/__tests__/cross-model-retry.test.mjs`（B5）
- `src/services/__tests__/generateJson-structured.test.mjs`（B6）
- `src/swarm/__tests__/background-coordinator.test.mjs`（B7）
- `src/swarm/__tests__/readonly-clamp.test.mjs`（B8）
- `src/memory/__tests__/fts-search.test.mjs`（C1）
- `src/memory/__tests__/source-tagging.test.mjs`（C2）
- `src/compact/__tests__/precipitate-deterministic.test.mjs`（C3）
- `src/memory/__tests__/concurrent-markdown.test.mjs`（C4）
- `src/utils/__tests__/utf8slice.test.mjs`（C5）
- `src/compose/__tests__/verify-retry.test.mjs`（D2）
- `src/distill/__tests__/distill-forms.test.mjs`（D4）
- `src/dream/__tests__/preserve-manual.test.mjs`（D5）
- `src/modes/__tests__/compose-triggers.test.mjs`（D6）

### F2 Live 集成测试（gated）
- `src/__tests__/live/integration-live.test.mjs`，`CHOVY_LIVE_TEST=1` 才跑：
  - 裁判：3 worker 真实跑（Minimax/GLM 分担）→ Arbitrator（Sonnet verify 档）→ 断言结构化 `{decision,confidence,synthesis,contributions,dissent}` 且 `judgeModel≠workerModel`。
  - 路由：`ModelRouter.routeTasks` 对 4 档任务，断言命中不同模型（多 provider 安装下）。
  - 召回：写入 source-tagged 记忆 → `recallMemories` 返回带 source。
  - Dream：跑一次 → 断言 MEMORY.md 落盘且含结构化段。
  - Distill：跑一次 → 断言 SKILL.md（或 command）落盘。
  - Compose：跑一个最小 task → 断言 implement 真实写文件。
- **成本控制**：每个 live 测试用最便宜档（cheap-explore）做 worker，verify 档做 judge；总 token 预算软上限。

### F3 全量验收
1. `npm test`（离线，确定性）→ 必须 0 失败。
2. `npm run verify`（UTF-8/ESM/语法/.env secrets/包干跑/audit/安装冒烟）→ 通过。
3. `CHOVY_LIVE_TEST=1 node --test src/__tests__/live/integration-live.test.mjs` → 捕获结果。
4. 写 `03-acceptance-report.md`（缺陷修 vs 未修、能力上线、测试结果、残留风险、默认变更与 env 还原表）。
5. 写 `04-test-report.md`（离线 + live + verify 三段结果）。

---

## 默认行为变更与还原速查表

| 变更 | 新默认 | 还原 env |
|------|--------|----------|
| 裁判聚合 | ON | `CHOVY_ARBITRATE=0` |
| 多模型路由 | ON | `CHOVY_AUTOROUTE=0` |
| worker 默认并发 | 24（原 8） | `CHOVY_SWARM_CONCURRENCY=8` |
| FTS5 召回 | ON | `CHOVY_MEMORY_SEARCH=like` |
| 记忆来源标签 | ON（schema 迁移） | N/A（列可空） |
| 自动 Dream/Distill | ON（已是默认） | `CHOVY_AUTO_DREAM=0`/`CHOVY_AUTO_DISTILL=0` |

所有权限 P0/P1 修复**不改变默认行为**，仅修 bug。

## 不改动清单（稳定性红线）
- 6 层权限**顺序**与"结构性安全覆盖所有模式"保证。
- SQLite 既有列（仅 ADD `source`）。
- `providers.mjs` 协议解析（仅修 `mimo` 关键词坍缩，因其阻塞路由）。
- `runAgent` 流式契约（仅 Coordinator 层加重试）。
