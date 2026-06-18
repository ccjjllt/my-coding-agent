<p align="center">
  <img src="assets/mascots/chovy-idle.gif" width="160" alt="Chovy Code"/>
</p>

<h1 align="center">Chovy Code</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <strong>简体中文</strong>
</p>

<p align="center">
  纯 JavaScript 实现的终端原生编码 Agent：多家 LLM、工具编排、细粒度权限、
  持久化记忆、子 Agent、以及基于 React/Ink 的 TUI。
</p>

<p align="center">
  <a href="#界面预览">界面预览</a> ·
  <a href="#运行要求">运行要求</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#配置">配置</a> ·
  <a href="#功能">功能</a> ·
  <a href="#模型与服务商">模型与服务商</a> ·
  <a href="#命令行参考">命令行</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="#参与贡献">参与贡献</a>
</p>

---

## 界面预览

<p align="center">
  <img src="photo/tui_1.png" width="800" alt="Chovy Code TUI - 对话界面"/>
</p>

<p align="center">
  <img src="photo/tui_2.png" width="800" alt="Chovy Code TUI - 工具执行"/>
</p>

---

## 项目简介

- **单入口、单屏幕。** 全屏 TUI 承载所有工作流：对话、工具调用、子 Agent、
  记忆、多 Agent 协作。
- **纯 ESM JavaScript。** 无 TypeScript 编译；`tsconfig.json` 仅用于
  JSDoc 类型检查。
- **开箱即用的多家服务商。** Anthropic、MiMo（Anthropic & OpenAI 兼容）、
  DeepSeek、GLM、Kimi、MiniMax；同协议族内自动故障切换。
- **六层权限体系。** 工具规则 → 模式过滤 → 模式收敛 → 自动分类 → 用户提示
  → 最终决策。Plan / Auto / Accept-Edits / Bypass / DontAsk 五种模式。
- **持久化记忆与 Skill。** SQLite + FTS5 跨会话记忆、Skill 注册表、分级压缩、
  Dream / Distill 自动巩固。
- **内建多 Agent。** Coordinator 最多并发 100 个 worker；Arbitrator 由
  judge 模型聚合；多档位模型路由。

---

## 运行要求

- Node.js **20.x 及以上**
- npm 10+
- macOS / Linux / Windows 10+
  （Windows 自动识别 Git Bash、`cmd.exe` 或 PowerShell；可用 `CHOVY_SHELL` 强制指定）
- 至少一个服务商 API key

可选：

- Git（用于 `/diff`、提交元数据、formatter 探测）
- VS Code（仓库内自带的适配器在 `sdks/vscode/`）

---

## 快速开始

### 从源码安装

```bash
git clone https://github.com/<your-org>/chovy-code.git
cd chovy-code
npm install
cp .env.example .env       # 然后至少设置一个 API key
npm run build              # 产出 dist/tui/index.mjs
node bin/tui.mjs
```

### 从 npm 安装

```bash
npm install -g chovy-code
chovy            # 全屏 TUI
chovycode        # 等价别名
cc               # 短别名
```

### 一次性运行

```bash
node bin/tui.mjs --model minimax/MiniMax-M2.7
node bin/tui.mjs --mode build --permission acceptEdits ./your/project
node bin/tui.mjs --port 27654         # 编辑器桥接模式
```

如果 `dist/tui/index.mjs` 不存在，`bin/tui.mjs` 会自动调用
`scripts/build-tui.mjs` 重新构建；加 `--no-build` 可禁用此回退。

---

## 配置

两个入口：`.env`（密钥与行为开关）和 `chovy.json`（项目级默认值）。

### `.env`

每个服务商的 key 都是可选的，未配置的服务商会被跳过。至少配置一项：

```dotenv
ANTHROPIC_API_KEY=
DEEPSEEK_API_KEY=
GLM_API_KEY=
KIMI_API_KEY=
MINIMAX_API_KEY=
MIMO_API_KEY=

# 可选：每家服务商的网关 / 代理 BaseURL
ANTHROPIC_BASE_URL=
DEEPSEEK_BASE_URL=
GLM_BASE_URL=
KIMI_BASE_URL=
MINIMAX_BASE_URL=
MIMO_BASE_URL=
```

`.env` 已在 `.gitignore` 中。`.env.example` 是仓库内的占位副本，
`npm run verify` 会强制其中只能含占位符，禁止真实密钥。

### `chovy.json`

```json
{
  "model": "minimax/MiniMax-M2.7",
  "default_agent": "build",
  "permissionMode": "default",
  "theme": "terminal",
  "enabled_providers": null,
  "disabled_providers": null
}
```

无需进入 TUI 即可查看解析后的配置：

```bash
node bin/tui.mjs --print-config
node bin/tui.mjs --print-providers
```

### 行为开关

均为可选。下表给出默认值。

| 开关 | 默认 | 作用 |
|---|---|---|
| `CHOVY_PROXY` | `1` | 引擎级服务商故障切换（5xx / 429 / 网络错误 -> 下一家） |
| `CHOVY_SWARM_CONCURRENCY` | `24` | Coordinator worker 并发数（上限 100） |
| `CHOVY_ARBITRATE` | `1` | Arbitrator judge 模型聚合 |
| `CHOVY_AUTOROUTE` | `1` | 多档位模型路由（cheap / standard / strong / verify） |
| `CHOVY_MEMORY_SEARCH` | `fts` | `fts` 走 SQLite FTS5；`like` 走子串扫描 |
| `CHOVY_RECALL_LLM` | `1` | LLM 选择型记忆召回 |
| `CHOVY_DISABLE_RECALL` | unset | 设为 `1` 关闭每轮记忆召回 |
| `CHOVY_CHECKPOINT_EVERY` | `5` | 会话检查点写入间隔（轮） |
| `CHOVY_AUTO_DREAM` | `1` | 每 8 轮自动 Dream 巩固 |
| `CHOVY_AUTO_DISTILL` | `1` | 每 16 轮自动 Distill 蒸馏 |
| `DISABLE_AUTO_COMPACT` | unset | 关闭自动压缩 |
| `CHOVY_TUI_DIFF` | `1` | 富 diff 渲染 |
| `CHOVY_TUI_RICH_RESULTS` | `1` | 工具结果结构化渲染 |
| `CHOVY_TUI_MARKDOWN` | `1` | 极简 Markdown 渲染 |
| `CHOVY_PATTERN_RECALL` | `1` | 跨会话代码片段复用 |
| `CHOVY_COORDINATOR_MODE` | unset | 阶段化编排 prompt（Research -> Synthesize -> Implement -> Verify） |
| `CHOVY_LIVE_TEST` | unset | 在 `src/__tests__/live/` 中跑付费的实时联调测试 |

---

## 功能

### 引擎

- **QueryEngine**（`src/query/QueryEngine.mjs`）：5 层 system prompt
  （override -> coordinator -> agent -> custom -> default），通过
  `streamWithProvider()` 流式调用，`runTools()` 批处理（只读并行、写串行），
  按阈值触发自动压缩。
- **AgentLoop**（`src/services/agent-loop.mjs`）：兼容性循环，子 Agent 复用
  同一套 provider/parser 路径。
- **Protocol Proxy**（`src/proxy/`）：双向 Anthropic <-> OpenAI 协议互转
  + 同协议族故障切换链，冷却基线 30s，指数退避至 5 分钟。

### 工具系统

所有工具基于 `buildTool()` 工厂，统一暴露 `isReadOnly`、`isDestructive`、
`checkPermission`。内置工具包含：

- `Bash`：argv 形式 shell 执行，输出截断，信号级中断。
- `FileRead` / `FileWrite` / `FileEdit`：原子写、二进制拒绝、路径安全、容量上限。
- `NotebookEdit`：仅 `.ipynb`，原子写、容量上限。
- `Glob` / `Grep`：约束在工作目录内；缺 `rg`/`ag`/`grep` 时回落到 JS 搜索。
- `WebFetch` / `WebSearch`：仅 HTTPS、拒绝本地/内网、跳转目标校验、响应大小上限。
- `Agent`：同步/后台子 Agent 启动器。
- `Compose`：多步组合工具。
- `LSP`、`TodoWrite`、`AskUserQuestion`、`Memory`、`Skill`、`PatternRecall`、
  `Coordinator` 等。

工具注册表：`src/tools/index.mjs::getAllTools()`。

### 权限模式

| 模式 | 用途 |
|---|---|
| `default` | 每个破坏性动作都询问 |
| `acceptEdits` | 自动通过常见编辑流；仍执行路径安全检查 |
| `plan` | 只读规划；写入被禁止 |
| `auto` | 白名单 + 只读 + 熔断 |
| `dontAsk` | 永不提示；不确定动作直接拒绝 |
| `bypassPermissions` | 仅限可信本地（别名 `bypass`、`--dangerously-skip-permissions`） |

启动时 `--permission acceptEdits`；运行中可在 TUI 输入 `/mode` 切换。

### 子 Agent

`general-purpose`、`Explore`、`Plan`、`verification`、`chovy-code-guide`，
以及位于 `<cwd>/.chovy/agents/*.md` 的用户自定义类型。

### 多 Agent 协作

- `src/swarm/Coordinator.mjs` 最多调度 100 个 worker（只读并行、写串行）。
- `src/swarm/Arbitrator.mjs` 由 judge 模型聚合 worker 输出，产出
  `{decision, confidence, synthesis, contributions, dissent}`。
- `src/services/model-router.mjs` 按 `cheap-explore`、`standard`、
  `strong-reason`、`verify` 四档位路由。

### 记忆与上下文

- 跨会话 SQLite + FTS5 记忆（`src/memory/MemoryStore.mjs`）。
- 多级压缩：`partialCompact`、`microCompact`、`snipCompact`、
  `autoCompact`、`hierarchicalCompact`。
- 团队记忆位于 `<cwd>/.chovy/memory/team/`，由多层 secret guard 防止凭证泄漏。
- Auto Dream（每 8 轮）与 Auto Distill（每 16 轮）将沉淀写入
  `MEMORY.md` / `SKILL.md`。

### Skill

内置 Skill + 项目 Skill（`.chovy/skills/`），支持基于 `paths:` glob 的
条件激活、嵌套发现、`lazy:` 懒加载。

### 编辑器桥接

```bash
node bin/tui.mjs --port 27654
```

仅监听 localhost 的控制面：

```
GET  http://localhost:27654/app
POST http://localhost:27654/tui/append-prompt
```

```json
{ "text": "In @src/app.mjs#L12-L20", "submit": false }
```

`submit: true` 时会立刻按主流程提交。手工输入、REPL、语音输入与编辑器追加
共用同一份 `InputProcessor`，安全/上下文规则一致。

仓库内自带 VS Code 适配器：`sdks/vscode/`。

---

## 模型与服务商

| 服务商 | 协议 | 环境变量 | 示例 model id |
|---|---|---|---|
| `anthropic` | Anthropic | `ANTHROPIC_API_KEY` | `anthropic/claude-sonnet-4-20250514` |
| `mimo_anthropic` | Anthropic 兼容 | `MIMO_API_KEY` | `mimo_anthropic/mimo-v2.5-pro` |
| `mimo` | OpenAI 兼容 | `MIMO_API_KEY` | `mimo/mimo-v2.5-pro` |
| `deepseek` | OpenAI 兼容 | `DEEPSEEK_API_KEY` | `deepseek/deepseek-chat` |
| `glm` | OpenAI 兼容 | `GLM_API_KEY` | `glm/glm-4.5` |
| `kimi` | OpenAI 兼容 | `KIMI_API_KEY` | `kimi/kimi-k2` |
| `minimax` | OpenAI 兼容 | `MINIMAX_API_KEY` | `minimax/MiniMax-M2.7` |

`src/services/providers.mjs::resolveProvider` 的解析顺序：

1. 命令行 / 配置中显式的 `provider/model`。
2. 仅给出 model 名时按关键字匹配；裸写 `mimo` 默认走经过校验的
   Anthropic 兼容 MiMo 端点。
3. 都没指定时取首个有 key 的服务商。

自建网关：为任何服务商设置 `<PREFIX>_BASE_URL`，例如
`ANTHROPIC_BASE_URL=https://your-gateway`。

故障切换默认开启（`CHOVY_PROXY=1`）：在**首字 token 之前**遇到
5xx / 429 / 网络错误时，proxy 把当前服务商置入冷却（30s 起，指数到 5 分钟），
切到下一家同协议服务商。流式中断不自动重试；
不同档位的备选由 `CHOVY_AUTOROUTE=1` 选择。

---

## 命令行参考

```text
chovy [path]                      在 <path> 启动（默认当前目录）
  -m, --model <id>                provider/model 选择
  --mode <build|plan|...>         工作模式
  --permission <mode>             权限模式
  --port <num>                    编辑器桥接端口
  --no-build                      跳过 dist/tui 自动重建
  --print-providers               打印已配置服务商后退出
  --print-config                  打印解析后的配置后退出
  --help                          打印完整帮助
  --dangerously-skip-permissions  bypassPermissions 别名（仅限可信本地）
```

可执行别名：`chovy`、`chovycode`、`cc`。

## 斜杠命令（TUI 内）

| 命令 | 作用 |
|---|---|
| `/help` | 内置命令帮助 |
| `/mode` | 切换工作模式 |
| `/permission` | 切换权限模式 |
| `/model` | 切换模型 |
| `/agents` | 列出/选择子 Agent |
| `/memory` / `/memory write <text>` | 查看或追加记忆 |
| `/goal [set <text>\|clear]` | 查看或设置当前目标 |
| `/distill` | 提炼重复出现的工作流 |
| `/diff` | 通过 argv 安全的 git 调用打印变更 |
| `/clear` | 清空对话区 |
| `/exit` | 退出 |

---

## 验证与发布门禁

```bash
npm run verify
```

本地一条命令完成发布门禁，依次跑：

1. `bin/`、`src/`、`scripts/`、`docs/` 下 `.mjs / .js / .json / .md` 的 UTF-8 校验。
2. 纯 ESM 校验（`.mjs` 内禁止 `require(`）。
3. `package.json` 元数据（description/license/keywords/`engines.node`/品牌 bin 名）。
4. `.env.example` 占位符强制。
5. `bin/tui.mjs` 与发布脚本的 `node --check` 语法检查。
6. `node --test src/**/*.test.mjs`（全量回归）。
7. `npm audit --audit-level=moderate`。
8. 离线 runtime smoke + provider stream smoke + install-from-tarball smoke。
9. `npm pack --dry-run --json` 打包内容校验。

直接跑某项 smoke：

```bash
npm test                                              # 全量测试
npm run smoke:runtime                                 # runtime smoke（离线）
npm run smoke:providers                               # provider stream smoke（离线）
CHOVY_LIVE_PROVIDER_SMOKE=1 npm run smoke:providers   # 实时 smoke（按需）
npm run smoke:providers:matrix                        # provider 矩阵
node scripts/provider-smoke.mjs --matrix --strict     # 发布级矩阵
```

默认 smoke 全离线、可重复；live 与 matrix 是按需的，会消耗真实额度。

---

## 仓库结构

```text
.
├── bin/tui.mjs              单一产品入口
├── dist/tui/index.mjs       React/Ink TUI 的 esbuild 产物（构建产物）
├── scripts/                 build / verify / smoke / install 脚本
├── sdks/vscode/             官方 VS Code 适配器
├── src/
│   ├── agents/              内置 + 用户子 Agent 运行时
│   ├── compact/             多级压缩
│   ├── coordinator/         编排模式 prompt
│   ├── ide/                 编辑器桥接（--port）
│   ├── memory/              SQLite + FTS5 记忆、团队记忆、secret guard
│   ├── modes/               权限与工作模式
│   ├── permissions/         六层权限引擎
│   ├── proxy/               协议互转 + 故障切换
│   ├── query/               QueryEngine + 共享流解析
│   ├── services/            providers、llmClient、model-router、repl、工具编排
│   ├── skills/              Skill 注册表、条件激活、懒加载
│   ├── swarm/               Coordinator + Arbitrator
│   ├── tools/               所有内置工具 + getAllTools() 注册表
│   └── tui/                 React/Ink TUI（生产路径）
├── docs/user/               面向用户的公开文档
├── assets/mascots/          UI 吉祥物
├── photo/                   TUI 界面截图
├── README.md / README.zh-CN.md / AGENTS.md / LICENSE
└── package.json / chovy.json / tsconfig.json
```

---

## 常见问题

- **`No API key configured`**：在 `.env` 中至少配置一个 `*_API_KEY`，或者
  通过 `--model <provider/model>` 指定一个已配置的服务商。
- **`Chovy TUI requires an interactive TTY.`**：stdin 被管道接管或运行在
  非 TTY 环境。可改用 `--print-providers` / `--print-config` 做无界面探查。
- **`dist/tui/index.mjs missing`**：执行一次 `npm run build`，或不要加
  `--no-build`。
- **Windows 出现 EBUSY / sqlite 锁**：关闭其他指向同一 `<cwd>/.chovy/memory/`
  的 Chovy 实例。SQLite 使用 WAL，`*.db-wal` 与 `*.db-shm` 是正常侧写。
- **服务商持续 5xx**：默认 `CHOVY_PROXY=1` 会在首字 token 前切换；
  流式中断后不会自动重试，可通过 `CHOVY_AUTOROUTE=1` 选用其他档位。
- **找不到 `rg` / `grep`**：Grep 会回落到有界 JS 扫描；建议安装 ripgrep。
- **TUI 出现乱码**：把终端切到 UTF-8（Windows 下 `chcp 65001`）。
  仓库内所有源码均为 UTF-8，`npm run verify` 会校验。
- **子 Agent 卡死**：在 TUI 取消或发送 SIGINT；SpawnManager 会传播中断
  并清理子进程。

---

## 安全与隐私

- `.env` 已在 `.gitignore`，并由 `scripts/verify.mjs` 排除出 `npm pack`。
  禁止提交真实密钥。
- 团队记忆写入器（`src/memory/teamMemory.mjs`）的所有 payload 都会经过
  `secretGuard.mjs`：识别 env 形式赋值、`sk-`/`AKIA`/`ghp_` 前缀、
  私钥块、高熵 token。
- WebFetch / WebSearch 拒绝本地/内网 host，跳转目标做严格校验。
- `bypassPermissions` 与 `--dangerously-skip-permissions` 跳过用户确认，
  但**仍执行**结构性路径安全检查。仅限可信本地树。
- Bash、FileWrite、FileEdit、NotebookEdit、Formatter、Git、MCP、Hooks、
  ProactiveAgent、SSH、Voice、Daemon、Clipboard 全部 argv-only 执行，
  不做 shell 字符串拼接。

漏洞报告请使用本仓库的 GitHub Security Advisories，不要在公开 issue 发布。

---

## 参与贡献

1. 从 `main` 拉分支：`feat/<topic>` / `fix/<topic>` / `chore/<topic>`。
2. 与现有风格一致：默认 ASCII；可在已有中文注释附近继续用中文。
3. 新源文件一律 `.mjs` ESM；不要使用 `require`，也不要新增 TypeScript 文件。
4. 在改动模块旁补 `*.test.mjs`；可单跑
   `node --test src/path/to/file.test.mjs`。
5. PR 前本地必须通过 **`npm run verify`**。
6. 如果改动了架构面，更新 `AGENTS.md`；如果改动了用户可见行为，
   更新 `docs/user/`。

PR 模板（建议）：

```text
### 摘要
### 变更范围
### 新增/更新的测试
### `npm run verify` 结果
### 风险与回滚
```

---

## 路线图

- [ ] 完成开源整改后的 v1.0.0 稳定版。
- [ ] 一等公民的 MCP HTTP/SSE 远端通道。
- [ ] 可插拔 provider 注册表与社区 provider。
- [ ] VS Code 适配器的独立 VSIX。
- [ ] 共用引擎的可选 Web UI。

---

## 许可证

[MIT](LICENSE) © Chovy Code 贡献者。

`assets/mascots/` 中的吉祥物素材版权归 Chovy Code 所有，仅授权用于本项目 UI。

---

## 致谢

构建在以下开源项目之上（致谢）：Anthropic SDK、OpenAI SDK、Ink、React、
esbuild、better-sqlite3、glob、commander、zod。
