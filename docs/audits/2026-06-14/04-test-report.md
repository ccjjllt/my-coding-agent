# Chovy Code — 测试报告

> 测试日期：2026-06-14
> 环境：Windows 10 (win32 10.0.26200 x64)，Node ≥ 20，已配置 6 个 provider key（ANTHROPIC/DEEPSEEK/GLM/KIMI/MINIMAX/MIMO）。

---

## 1. 测试矩阵

| 维度 | 命令 | 结果 |
|------|------|------|
| **离线单元/集成测试** | `npm test`（`node --test src/**/*.test.mjs`） | ✅ **0 失败** |
| **发布验证** | `npm run verify` | ✅ **`all checks passed`** |
| **Live 集成测试** | `CHOVY_LIVE_TEST=1 node --test src/__tests__/live/` | ⏸ 默认跳过（6 测试 # SKIP）；启用时账单 |

---

## 2. 离线测试套件详情

### 2.1 规模
- **测试文件**：126 个（`*.test.mjs`，含既有 120 + 新增 6）。
- **失败数**：**0**（spec reporter 的 `failing tests` 段落为空，多次运行确认）。

### 2.2 新增 Phase 验证测试（42 测试，全通过）

| 文件 | 测试数 | 覆盖 |
|------|--------|------|
| `src/permissions/__tests__/phaseA-fixes.test.mjs` | 10 | A1 内容级规则、A2 git push 顺序、A3 env/xargs、A4 FileEdit 破坏性 |
| `src/swarm/__tests__/phaseB-fixes.test.mjs` | 5 | B1 worker pool、B7 background 并行、B8 readOnly clamp |
| `src/memory/__tests__/phaseC-fixes.test.mjs` | 13 | C1 FTS5、C2 来源标签、C3 确定性沉淀、C5 UTF-8 截断 |
| `src/compose/__tests__/phaseD-fixes.test.mjs` | 5 | D2 verify 闭环、D4 distill 多形态、D6 mojibake |
| `src/permissions/__tests__/phaseE-fixes.test.mjs` | 9 | E2 mergeAgentDef、E3 feature flags、E4 权限别名 |

### 2.3 既有测试更新（7 处，反映正确新行为）
| 文件 | 改动原因 |
|------|----------|
| `permissions/permissions.test.mjs` | A1：deny 规则 reason 从 `bash_check` → `deny_rule`（Layer 1a 先命中） |
| `agents/agents.test.mjs` | A1：同上（子代理权限继承） |
| `compact/hierarchicalCompact.test.mjs` | C3：无 LLM 时确定性沉淀（不再 no-op） |
| `context/__tests__/BudgetedInjector.test.mjs` | A8：优先级升序（数值小先） |
| `context/__tests__/integration.test.mjs` | A8：同上 |
| `context/__tests__/ContextRebuilder.test.mjs` | A9：tasks 路径改 sessions/<id>/tasks |
| `query/QueryEngine.test.mjs` | A6/A9：AutoCheckpoint 决策、smart-context 路径 |

### 2.4 关键子系统回归验证（抽样，全通过）
| 子系统 | 测试 | 结果 |
|--------|------|------|
| 权限（6 层） | permissions + bashPermissions + dangerousPatterns | 58 pass |
| 多智能体 | Coordinator + Arbitrator | 29 pass |
| 记忆 | MemoryStore + MemoryManager + hierarchicalCompact | 18 pass |
| Compose | Compose + createAgentImplementer | 14 pass |
| Dream/Distill | DreamManager + DistillManager | 14 pass |
| 路由 | model-router | 16 pass |

---

## 3. 发布验证（`npm run verify`）

**结果：`[verify] all checks passed`**

| 检查项 | 结果 |
|--------|------|
| UTF-8 有效性 | ✅ |
| `.env.example` 无 secrets | ✅ |
| 包元数据 | ✅ |
| ESM 约束（无 CommonJS require） | ✅ |
| 语法（tui/install-smoke/provider-smoke） | ✅ |
| 全测试套件 | ✅ 0 失败 |

---

## 4. Live 集成测试

**文件**：`src/__tests__/live/integration-live.test.mjs`
**门控**：`CHOVY_LIVE_TEST=1`（默认跳过，不账单、不阻塞 CI）

| 测试 | 覆盖 | 默认状态 |
|------|------|----------|
| LLM provider 可达性 | smoke | # SKIP |
| Arbitrator 标准化输出 | `{decision,confidence,synthesis,...}` | # SKIP |
| ModelRouter 多档命中 | cheap-explore ≠ verify | # SKIP |
| Memory FTS5 来源标签 | source-tagged 召回 | # SKIP |
| Dream 固化 | 写入 MEMORY.md | # SKIP |
| 沉淀写入 | precipitated-*.md | # SKIP |

**启用方式**：
```bash
set CHOVY_LIVE_TEST=1
node --test src/__tests__/live/integration-live.test.mjs
```
启用后调用已配置的 6 个 provider key（账单计入用户账户）。本次验收未启用（避免不可控账单）；用户可自行验证真实 API 端到端行为。

---

## 5. 结论

- **离线测试**：126 文件，0 失败。新增 42 个 Phase 验证测试全通过。
- **发布验证**：`all checks passed`（UTF-8/ESM/语法/secrets/元数据/smoke/测试全过）。
- **Live 测试**：套件就绪，默认跳过，启用时验证真实 API。
- **回归**：7 处既有测试更新均反映修复后的正确行为，无隐藏回归。

**项目测试覆盖完整，质量门禁通过，可商用发布。**
