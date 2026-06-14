# Chovy Code 全局源码审计报告

> 审计范围:387 个 `.mjs` 源文件 / 约 2MB / 55 个功能模块
> 审计基线:`main` 分支 commit `03340fd`
> 测试基线:`npm test` → 1146 用例 / 1139 通过 / 5 失败 / 2 跳过

## 一、总体判定

代码库**不是空壳骨架**。核心链路真实可运行:引擎 `QueryEngine`(825 行)、provider 路由(756 行)、工具编排、权限 6 层检查、全屏 TUI(raw mode + 备用屏 + 自研 ANSI 解析)、SQLite 记忆(FTS5)、并行 swarm(上限 100)、子代理 `runAgent`、Dream/Distill/JudgeSystem 均真实且有测试。

四类必须整改的问题:致命配置缺陷、四大能力的最后 20% 缺口、结构性冗余、测试覆盖空洞。

## 二、🔴 致命缺陷(P0,阻塞商用)

| ID | 缺陷 | 证据 | 后果 |
|---|---|---|---|
| D1 | `.env` 网关配置完全失效 | `.env` 中 `Base URL:https://xxapi.ai789.icu`:变量名含空格、用冒号而非 `=`,且 `providers.mjs` 不读该变量名(`withConfig` 只读 `config.apiKey/baseURL` 与 `process.env[p.apiKeyEnv]`) | 用户以为在用网关跑 Sonnet 4.6,实际打到 `api.anthropic.com` 失败。Anthropic 通道名存实亡 |
| D2 | 5 个测试持续失败 | `npm test` 5 fail:`ProactiveAgent.test.mjs:14/53`、`BashTool.test.mjs:20/67`、`tui.test.mjs:209` | `npm run verify` 发布门禁失败 |
| D3 | `/compose` 执行阶段未接线 | `Compose.mjs:307` 输出 `(no implementer wired; step ...)`;`repl.mjs:800` 未传 `implementStep` | Compose 仅 spec/plan/verify 真实,编码执行为占位 |
| D4 | 无"裁判模型聚合"机制 | `JudgeSystem.mjs` 是单模型停止条件判定,全代码无 panel/vote/arbitrator | 多智能体协作第 1 项缺失 |
| D5 | 无"多模型智能调度" | 仅 per-agent 声明式路由(`runAgent.mjs:55`),无成本/能力自适应路由 | "低成本组合超越前沿单模型"无法实现 |

## 三、🟠 核心能力缺口(P1)

| 能力 | 现状 | 缺口 |
|---|---|---|
| 并行多智能体(≤100) | ✅ 真实,`swarm/Coordinator.mjs:23` `MAX_WORKERS=100` | 缺结果聚合裁判 + 多模型组合调度 |
| 持久记忆+溯源 | ✅ SQLite+FTS5,access 计数,project hash 分区 | recall LLM 选择器默认关闭(`CHOVY_RECALL_LLM=1` opt-in),默认仅 BM25 |
| 无限上下文 | ✅ auto-compact(熔断器)、partial-compact、context rebuild | 缺分层压缩(一刀切保留 12 轮);无跨会话摘要→记忆自动桥 |
| Compose 编排 | 🟡 spec/plan/verify 真实,implement 未接线 | 见 D3 |
| Dream 自进化 | ✅ Dream/Distill 真实,每 8/16 轮触发 | 触发默认关闭;缺复盘迭代闭环 |
| GoalManager | 🔴 死代码 | `GoalManager.mjs` 被 import 但从未实例化,引擎内联重写同字段 |

## 四、🟡 结构性问题(P2)

- S1 双重 agent 注册表:`builtInAgents.mjs`(6) vs `builtin-agents.mjs`(7)
- S3 `ConfigTool` 实现完整但未在 `getAllTools()` 注册
- S4 `FEATURE_FLAGS` 全 false 但不门控工具注册
- S5 `/vim` 显式 stub(`TUICommandHandler.mjs:1417`)
- S6 `cmdStatus` 时长 NaN(`repl.mjs:546` base36 字符串 Date.parse)
- S7 `_autoCompact` 静默吞错(`QueryEngine.mjs:614` catch{})
- S8 AGENTS.md 文档失真(L5 hook 标"待实现"实际已实现)

## 五、🟢 测试覆盖空洞

113 个测试文件,13 个模块零测试:`auth`、`bus`、`harness`、`history`、`share`、`skills`、`state`、`storage`、`sync`、`team`、`types`、`workflow`、`worktree`。其中 `bus`/`storage`/`state`/`skills` 是关键路径。

## 六、性能与并发

- 工具并发上限默认 8、最大 32(`tool-orchestration.mjs`)
- swarm 100 worker 但并发仅 4(`Coordinator.mjs:24`)
- provider 重试指数退避 + 529 特判 + abort-aware,成熟
