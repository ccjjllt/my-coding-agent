# Chovy Code 优化重构执行计划表

> 基于 `AUDIT-REPORT.md`,7 个阶段、严格按"止血→补核心→清结构→加测试→验收"推进。
> 每阶段有明确入口/出口标准和可验证证据。

## 阶段总览

| 阶段 | 目标 | 出口标准 |
|---|---|---|
| P0 止血 | 致命配置 + 测试红 + 静默吞错 | `npm test` 全绿、`npm run verify` 通过、4 模型连通 |
| P1 多智能体升级 | 裁判聚合 + 多模型调度 | Coordinator 产出聚合结构化结果,支持异构 worker |
| P2 记忆与上下文 | recall 默认开 + 分层压缩 + 摘要桥 | 跨会话记忆自动复用,长对话分层压缩 |
| P3 Compose 编排 | implement 接线 + 完整四步 | `/compose` 真实跑完 spec→plan→exec→verify |
| P4 Dream 自进化 | 触发默认开 + 复盘闭环 | dream 回灌 prompt,可观测自进化指标 |
| P5 清结构 + 补测试 | 消冗余 + 填零测试模块 | 单一注册表、关键路径全覆盖 |
| P6 全维度测试 + 验收 | 并发/多模型/边界/商用 | 验收报告,无 bug |

---

## P0 止血(必须先做,零风险)

| ID | 任务 | 涉及文件 | 验证 |
|---|---|---|---|
| P0.1 | 修 `.env` 网关:改为合法格式 + providers 支持 `ANTHROPIC_BASE_URL` 等 env 覆盖 | `.env`、`providers.mjs`(withConfig) | 网关 base URL 生效 |
| P0.2 | 修 BashTool Windows shell:`resolveShellCommand` 查 PATH 上的 bash/sh,cmd fallback 不用 `/s` | `BashTool.mjs` | `node -e` 引号命令正确输出 |
| P0.3 | 修 ProactiveAgent / tui.test 同源 shell 截断 | `ProactiveAgent.mjs` | 5 失败测试转绿 |
| P0.4 | 修 `_autoCompact` 静默吞错:发布 `compact_failed` 事件 | `QueryEngine.mjs:614` | 错误可观测 |
| P0.5 | 4 模型 smoke + `npm test` + `npm run verify` 全绿 | — | 发布门禁通过 |

---

## P1 多智能体协作升级

| ID | 任务 | 新增/改动 |
|---|---|---|
| P1.1 | 新增 `src/swarm/Arbitrator.mjs`:多 worker 输出 → 裁判 LLM 聚合 → 标准化 `{decision, confidence, synthesis, dissent}` | 新文件 + 测试 |
| P1.2 | Coordinator 完成后可选调用 Arbitrator | `swarm/Coordinator.mjs` |
| P1.3 | 新增 `src/services/model-router.mjs`:按任务类型/成本路由(cheap-explore/strong-reason/verify 三档) | 新文件 + 测试 |
| P1.4 | swarm worker 任务可指定 `model`,按路由分配 | `Coordinator.mjs`、`CoordinatorTool.mjs` |
| P1.5 | 并发度可配置,默认提至 8 | `Coordinator.mjs:24` |

---

## P2 持久记忆与无限上下文

| ID | 任务 | 文件 |
|---|---|---|
| P2.1 | recall LLM 默认开启(env 可关) | `QueryEngine.mjs:332` |
| P2.2 | 新增分层压缩:近端逐字/中段摘要/远端沉淀 | `compact/hierarchicalCompact.mjs` |
| P2.3 | 摘要自动写入 MEMORY.md 跨会话复用 | `compactEngine.mjs` + `DreamManager` |
| P2.4 | recall 结果带 `source`/`accessedAt`,注入 prompt 可见来源 | `MemoryRecall.mjs` |

---

## P3 Compose 编排模式

| ID | 任务 | 文件 |
|---|---|---|
| P3.1 | REPL 调用 `compose()` 时传入基于 `runAgent` 的 implementer | `repl.mjs:800`、`Compose.mjs` |
| P3.2 | 标准化四步全链路真实 | `Compose.mjs` |
| P3.3 | `workMode=compose` 自动进入编排 | `QueryEngine.mjs` |
| P3.4 | run 产物落盘 + 可恢复 | `Compose.mjs` |

---

## P4 Dream 记忆固化与自进化

| ID | 任务 | 文件 |
|---|---|---|
| P4.1 | auto-dream/auto-distill 默认触发(env 可关) | `QueryEngine.mjs:147` |
| P4.2 | dream 产出回灌 prompt(补强已有桥) | `DreamManager.mjs` + `ContextRebuilder` |
| P4.3 | 删/激活 GoalManager 死代码 | `GoalManager.mjs`、`QueryEngine.mjs:43` |
| P4.4 | 自进化指标(dream/distill 命中率)可观测 | 新增 metrics 事件 |

---

## P5 清结构 + 补测试

- 消除双重注册表、注册 ConfigTool、修 FEATURE_FLAGS 门控、修文档、修 NaN、处理 `/vim` stub。
- 为 13 个零测试模块补关键路径测试:`bus`、`storage`、`state`、`skills` 优先。

---

## P6 全维度测试 + 验收

- 单模块 / 全链路 / 并发压测(100 worker)/ 多模型适配 / 边界异常 / 商用 verify。
- 产出 `ACCEPTANCE-REPORT.md`。
