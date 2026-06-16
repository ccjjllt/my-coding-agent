# Chovy Code TUI 全量审计报告（2026-06）

审计日期：2026-06-16
审计基线：`npm test` 1705/1713 通过；`bin/tui.mjs --help` 正常；`dist/tui/index.mjs` 已构建。
对标参考：`D:/Desktop/MiMo-Code-main/`（OpenCode/MiMo, Bun + TS）、`D:/Desktop/cc-haha-main/`（Claude-Code 本地版, Bun + TS + Ink）。

## 范围

- `bin/tui.mjs`（135 行入口）
- `src/tui/runtime/`（TUIRuntime/Shutdown/EarlyInput/PluginRuntime/ControlServer）
- `src/tui/commands/TUICommandHandler.mjs`（60+ 斜杠命令）
- `src/tui/react/`（Ink/React 渲染层 TSX + 共享 helper TS）
- `src/tui/react/components/dialogs/`（Help/Theme/Model/Session/Confirm）
- `scripts/verify.mjs`、`scripts/build-tui.mjs`、`.env.example`
- 与 TUI 直接相关的 `src/services/providers.mjs`、`src/permissions/`、`src/tui/react/statusLine.ts`

## 关键发现汇总

| 编号 | 等级 | 模块 | 现象 / 风险 | 建议 |
|------|------|------|-------------|------|
| S1 | 严重 | 安全 | 工作区 `.env` 留有真实 API Key（Anthropic/GLM/Kimi/MiniMax/MiMo/DeepSeek），`scripts/verify.mjs` 的 secret 检测仅扫 `.env.example`，未对工作区 `.env` 做拒绝清单/泄漏告警 | `verify.mjs` 增加 secret deny-list 扫描；`loadTUIEnv()` 在加载真 .env 时打印一次状态行；README/.env.example 强警示 |
| S2 | 严重 | 启动 | 非 TTY 启动 `node bin/tui.mjs` 时 Ink raw mode 报错 + ErrorOverview 重复 key，体感像崩溃；缺干跑模式 | `bin/tui.mjs` 顶部检测 `process.stdin.isTTY`，非 TTY 回到 dry-run 提示；提供 `--print-config`/`--print-providers` 两个非交互输出 |
| S3 | 严重 | 构建 | `ensureBuiltDist()` 在缺 dist 时同步 spawn esbuild，`stdio: 'inherit'` 把 `[build-tui] built in...` 噪声混入 stderr；缺 `--no-build` 旁路 | 构建脚本默认静默成功，错误才打印；`bin/tui.mjs` 加 `--no-build` 跳过自动构建 |
| S4 | 严重 | 透传 | `bin/tui.mjs` 把 `resolveProvider().provider` 直接当 `{name,id?}` 传给 React 层，但 providers.mjs 不返回 `id`，下游 sidebar/status 缺 providerKey | 把 `resolved.providerKey` 当 `provider.id` 透传；StatusLine 同时显示 name + key |
| O1 | 高 | 重构 | `App.tsx` `useInput` 在单回调内塞 7 类优先级（picker/dialog/suggestion/history/Ctrl/输入），可读性差、扩展难 | 抽 `hooks/useTUIKeyboard.ts`，按优先级链分层 |
| O2 | 高 | UI 一致性 | iOS 配色已写在 `theme.ts`，但 5 个 dialog（Model/Session/Theme/Help/Confirm）各自硬编码 `borderStyle/borderColor/paddingX`，重复且风格漂移风险 | 抽 `components/Surface.tsx`（`Card`/`Banner`/`Divider`/`PickerListItem`），统一 dialog 外观 |
| O3 | 高 | 信息密度 | `StatusLine` 没有展示 in/out tokens、failover/cooldown、auto-route tier、当前 turn 用时；密度低于 ClaudeCode | `statusLine.ts` 增 `cells` 数组，按宽度分级展示 in/out/cost/tier/cooldown |
| O4 | 中 | 布局 | Sidebar 仅在 ≥116 列才显示，多数 16:9 终端（90~115）看不到 | 阈值降到 ≥90，<90 隐藏 |
| O5 | 中 | 交互 | Picker（Model/Session/Theme）无 type-ahead 过滤；模型清单很长时不便定位 | 在 `App.tsx`/各 picker 加 query 状态 + 字符过滤 |
| O6 | 中 | 多字节 | `acceptSuggestion` 用 string index，而 `promptEditor` 用 codePoint 游标；中日韩、emoji 同时使用会错位 | 统一在边界做 `codePointOffsetToStringIndex` 转换，`acceptSuggestion` 接收 codePoint trigger |
| O7 | 中 | 历史 thinking | `MessageRow.ThinkingContent` 默认 head 模式，关键结论容易被裁掉；live thinking 已是 tail | 历史 thinking 也走 tail 模式 |
| O8 | 高 | 体验 | `GroupedToolMessage.tsx` 已实现但 App.tsx/MessageList 没用，连续工具结果会刷屏 | `MessageList` 渲染前合并连续 `kind:'tool'` |
| O9 | 低 | 提示 | `/voice`、`/lsp`、`/mcp connect` 缺前置依赖检查失败提示 | `TUICommandHandler` 在执行前给出明确 toast |
| O10 | 低 | 关闭 | `TUIRuntime.close()` 中 controlServer 关闭顺序导致 in-flight external prompt 可能被丢弃 | shutdown 顺序调整：先停外部输入源，再 flush 引擎 |
| O11 | 低 | dialog 视觉 | ConfirmDialog 中文/iOS 风格还残留方框 unicode；Theme/Model/Session 列表无圆角分隔 | 用 Surface 抽象统一样式 |
| O12 | 低 | 启动横幅 | Header 没显示当前 cwd / git 分支 / 失败 provider 个数等环境信号 | Header 增加二级信息行（≥90 列） |

## 测试基线

- `npm test` —— 1713 用例，1705 pass，0 fail，8 skipped（live provider 矩阵），耗时约 66s
- `bin/tui.mjs --help` —— 正常输出 12 行帮助
- `dist/tui/index.mjs` —— 已构建，同步 spawn 入口可用

## 与对标产品的差距

- ClaudeCode（cc-haha）已成熟实现：连续工具调用折叠（GroupedToolUseContent）、type-ahead picker、Ctrl+E 切换扩展视图、Diff hover、状态栏多 cell 分级、Sidebar 总在场。Chovy 已实现 Toasts/Spinner/Mascot/Markdown 渲染但前述四项缺位。
- MiMo-Code（OpenCode）已成熟实现：Coordinator 阶段化、多 tier auto-route、provider failover；Chovy 这部分基础设施已完整（`src/swarm/`、`src/proxy/`），但 TUI 没把 tier/cooldown 暴露到状态栏。

## 优先级排序

1. **S1-S4**：安全与启动稳定性（影响线上发布）
2. **O2 / O8 / O3 / O7**：用户感知最强的 UI 体验
3. **O5 / O4 / O6**：交互细节
4. **O1**：纯重构（最后做，最大影响面）
5. **O9-O12**：补完

下一文档：`docs/tui-audit/TUI_REFACTOR_PLAN_2026_06.md` 提供分步落地计划与回归点。
