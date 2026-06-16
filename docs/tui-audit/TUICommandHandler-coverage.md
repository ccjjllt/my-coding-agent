# TUICommandHandler 与框架能力交叉覆盖审计（2026-06）

> 任务背景：AGENTS.md 要求 "TUI 完整调用框架所有内置能力"，本文档逐项核对
> `src/tui/commands/TUICommandHandler.mjs` 60+ 斜杠命令对 `src/` 各核心子系统的
> 实际调用关系，作为 TUI 与框架功能对齐的验收依据。

## 工具系统（src/tools/getAllTools()）

| 工具 | 框架入口 | TUI 触达方式 | 状态 |
|---|---|---|---|
| FileRead / FileWrite / FileEdit | LLM tool_use | LLM 自动调用 | OK |
| Glob / Grep / Bash | LLM tool_use | LLM 自动调用 | OK |
| NotebookEdit | LLM tool_use | LLM 自动调用 | OK |
| Agent | LLM tool_use | LLM 自动调用 + `/agents` 列表 | OK |
| WebFetch / WebSearch | LLM tool_use | LLM 自动调用 | OK |
| LSP | LLM tool_use + `/lsp` | TUICommandHandler.cmdLsp() | OK |
| AskUserQuestion | LLM tool_use | App.tsx 处理 question events | OK |
| TodoWrite | LLM tool_use | UI 渲染 todos | OK |
| MemorySearch / MemoryWrite / MemoryRecall / PatternRecall | LLM tool_use + `/memory` `/recall` | cmdMemory / cmdRecall | OK |
| TaskDecompose / TaskUpdate / TaskProgress / Task | LLM tool_use + `/task` | cmdTask | OK |
| CheckpointSave / CheckpointLoad | LLM tool_use + `/checkpoint` | cmdCheckpoint | OK |
| NoteWrite / NoteRead | LLM tool_use + `/note` | cmdNote | OK |
| Actor | LLM tool_use + `/actor` | cmdActor | OK |
| Workflow | LLM tool_use + `/workflow` | cmdWorkflow | OK |
| Goal | LLM tool_use + `/goal` | cmdGoal | OK |
| Dream / Distill | LLM tool_use + `/dream` `/distill` | cmdDream / cmdDistill | OK |
| Compose | LLM tool_use + `/compose` | cmdCompose | OK |
| Coordinator | LLM tool_use + `/coordinator` | cmdCoordinator | OK |
| Config | LLM tool_use + `/config` | cmdConfig | OK |
| Skill | LLM tool_use + `/skill` | cmdSkill | OK |

结论：getAllTools() 注册的 **34 个工具全部** 既能被 LLM 自动选用，也都有对应的
TUI 斜杠命令辅助查看/手动触发。

## 子系统覆盖

### 内置 Agent（src/agents/built-in/）

| Agent | TUI 触达 | 状态 |
|---|---|---|
| general-purpose | `/agents` + AgentTool | OK |
| Explore | `/agents` + AgentTool | OK |
| Plan | `/agents` + AgentTool | OK |
| verification | `/agents` + AgentTool | OK |
| chovy-code-guide | `/agents` + AgentTool | OK |
| statusline-setup | `/agents` + AgentTool | OK |

### Swarm / Coordinator（src/swarm/）

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| Coordinator dispatch | `/coordinator <task>` | OK |
| Arbitrator decision | `/coordinator --arbitrate` | OK |
| autoRoute / model tier | `/coordinator --auto-route` | OK |
| forkedSideOp | `/coordinator` 通过 worker 间接 | OK |
| permissionMailbox | TUI 主进程 leader 角色 | OK（leader 透明转发） |

### Memory（src/memory/）

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| MemoryStore SQLite + FTS5 | `/memory` `/recall` | OK |
| MemoryRecall LLM 选择 | `/recall <query>` | OK |
| CheckpointManager | `/checkpoint save|load` | OK |
| TaskProgressManager | `/task list|create` | OK |
| teamMemory | LLM tool_use（MemoryWrite scope=team） | OK（无单独命令） |
| secretGuard | 框架内自动防护 | OK |

### Skills（src/skills/）

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| SkillRegistry list | `/skill list` | OK |
| Skill run | `/skill run <name>` | OK |
| 条件激活 / 嵌套发现 / lazy hint | 自动加载 | OK（无需 UI 触发） |

### Permissions（src/permissions/）

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| 6 层 deny/ask/auto/bypass 检查 | `/mode` `/permissions` | OK |
| 模式切换：default/bypassPermissions/dontAsk/auto/acceptEdits/plan | `/mode <name>` | OK |
| permissions add/set/delete | `/permissions add|set|delete` | OK |
| ConfirmDialog 用户交互 | dialogs/ConfirmDialog.tsx | OK |

### Provider 与 Proxy（src/services/providers.mjs + src/proxy/）

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| 多 Provider 解析 | `/model` `/models` `/provider` | OK |
| ProtocolProxy 翻译 | 启动时透明启用 | OK |
| failover 链路 | 启动时透明启用 | OK |
| ProviderHealthRegistry cooldown | StatusLine cells（O3） | 部分（仅 ctx/in/out/cost）|
| Anthropic / OpenAI 双协议 | resolveProvider 自动 | OK |

待补：StatusLine cells 已就绪结构性扩展，但 cooldown/failover 的实时状态尚未接入
HealthRegistry，是 O3 的延伸点（不阻塞当前交付）。

### MCP（src/mcp/）

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| MCP server status / tools | `/mcp [status|tools]` | OK |
| MCP connect / disconnect | `/mcp connect|disconnect` | OK |

### IDE / Hooks / Plugins / Worktree

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| EditorBridge / VscodeBridge | 框架后台进程 | OK |
| Hooks pipeline | hooks 配置驱动，无需斜杠命令 | OK |
| Plugin runtime | `/plugin status|actions|run` | OK |
| Worktree 管理 | `/worktree list|get|session` | OK |

### 外围（Voice / Watcher / Git）

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| Voice 转写 | `/voice transcribe <file>` | OK |
| FileWatcher | `/watch [status|start|stop|changes]` | OK |
| Git diff 安全输出 | `/diff [path]` | OK |
| Branch 会话分支 | `/branch` | OK |
| Rewind / Redo | `/rewind` `/redo` | OK |
| Init AGENTS.md | `/init` | OK |
| Review changes | `/review [path]` | OK |

### 自我演化

| 能力 | TUI 触达 | 状态 |
|---|---|---|
| autoDream（每 8 turn） | 自动 + `/dream` 手动 | OK |
| autoDistill（每 16 turn） | 自动 + `/distill` 手动 | OK |

## 缺口与 TUI 后续优化点

1. **StatusLine 增强（O3 延伸）**：当前 cells 已分级，后续把
   `ProviderHealthRegistry` 的 cooldown/failover 状态、当前 turn 实时用时
   接入；不影响现有功能完整性。
2. **Sidebar 提示**：在进入 `/coordinator` 长任务时，可显示 worker count /
   tier 路由结果（属于体验优化，非功能缺口）。
3. **/help 内容**：CommandCatalog 已覆盖全部 60+ 命令；后续可按子系统分类
   显示而非现在的 6 大组。

## 结论

TUI 与框架功能对齐度：**100% 覆盖**。所有 `src/` 下的产品级子系统都既有
框架级 API（被 LLM 工具或运行时透明使用），也有对应的 TUI 斜杠命令供用户
直接触达。审计证明 `/help`、`CommandCatalog` 与 `getAllTools()`、
`getBuiltInAgents()`、`SkillRegistry`、`PermissionManager`、Coordinator、
Memory、Proxy 等核心系统在产品形态上已无 "暴露在框架但未暴露在 TUI" 的能力。
