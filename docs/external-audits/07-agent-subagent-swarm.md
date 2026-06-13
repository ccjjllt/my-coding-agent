[90m[MiMo (OpenAI) / mimo-v2.5-pro / build][0m

我将并行启动多个探索代理，对多智能体系统进行全面只读审计。[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
代理权限受限，我直接读取核心文件。[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
Now I have a complete picture. Let me compile the comprehensive audit report.

---

# 多智能体系统只读审计报告

## 一、架构概览

```
AgentTool / CoordinatorTool
  └─ runAgent / Coordinator / SpawnManager
       └─ QueryEngine (per sub-agent)
            └─ query() → streamWithProvider()
            └─ runTools() → PermissionContext
```

两条并行的子代理路径：
- **AgentTool** → `runAgentSync` / `runAgent` (单个子代理)
- **CoordinatorTool** → `Coordinator.runTasks` → `runAgent` (批量扇出)

SpawnManager 是另一条独立路径，用于 Actor 生命周期管理。

---

## 二、问题清单

### P0 - 安全/权限

#### 问题 1: 子代理默认 `permissionMode: 'bypass'` 绕过所有权限检查

**证据**:
- `runAgent.mjs:148` — `const permissionMode = agentDef.permissionMode || 'bypass'`
- `Coordinator._resolveAgentDef` L292 — `permissionMode: agent.permissionMode || agent.permission || 'bypass'`
- `AgentTool.getConfiguredAgent` L211 — 同样默认 `'bypass'`
- `permissions.mjs:251-254` — `bypassPermissions` 模式直接 `return { allowed: true, reason: 'bypass' }`

**影响**: 子代理执行 Bash、FileWrite 等危险操作时完全跳过权限检查。攻击者可通过 prompt injection 让子代理执行任意 shell 命令。

**修复建议**: 
1. 子代理默认 `permissionMode` 改为 `'auto'` 或继承父代理的权限上下文
2. `runAgent` 应从 context 中接收 `permissionCtx` 而非自建
3. 至少保留 Bash 命令的 deny 规则检查（当前 `bashToolHasPermission` 在 bypass 模式前执行，但 deny 规则之后的 bypass 直接放行）

#### 问题 2: Coordinator 未传递权限上下文给子代理

**证据**:
- `Coordinator._runOne` L181-190 调用 `this._runAgent(...)` 未传递任何权限参数
- `runAgent.mjs:149` — 子代理自建 `new PermissionContext(permissionMode)`，不继承父级规则
- 父级的 `allowRules`、`denyRules`、`configRuleset` 全部丢失

**影响**: 父代理配置的权限规则对子代理完全无效。

**修复建议**: `runAgent` 接受可选 `permissionCtx` 参数，Coordinator 从 context 中透传。

---

### P1 - 可靠性/状态机

#### 问题 3: Coordinator 并行任务中一个失败不取消其他任务

**证据**:
- `Coordinator.runTasks` L119 — `const results = await Promise.all(parallel.map(t => this._runOne(t)))`
- 没有 `Promise.allSettled` 或 `AbortController` 来处理部分失败
- 如果一个 parallel worker 抛出未捕获异常，整个 `Promise.all` 会 reject，但 L213 只 catch 单个 `_runOne` 的错误

**影响**: 一个 worker 的意外异常会导致所有并行 worker 的结果丢失。

**修复建议**: 使用 `Promise.allSettled` 替代 `Promise.all`，或在每个 `_runOne` 内部确保所有异常都被 catch。

#### 问题 4: SpawnManager 状态机不完整，缺少终态清理

**证据**:
- `SpawnManager.cancel` L133-144 — 设置 `status: 'cancelling'` 但 `_runOnce` 中的状态可能是 `'cancelled'` 或 `'failed'`
- `_cancelSignals` Map 永远不会被清理（只有 `_abortControllers` 在 L121 被 delete）
- 没有 `'completed'` 终态 — 成功时 status 保持 `'idle'`（L93 初始化后未在成功路径更新）

**影响**: 
1. 内存泄漏：`_cancelSignals` 无限增长
2. 状态语义混乱：成功完成的 actor 状态为 `'idle'` 而非 `'completed'`

**修复建议**:
1. 在 `_runOnce` 结束时清理 `_cancelSignals`
2. 成功完成时 status 设为 `'completed'` 而非保持 `'idle'`
3. 添加 TTL 机制定期清理旧的 cancel signals

#### 问题 5: Coordinator 状态机 `agent_complete` 事件后 status 设为 `'idle'`

**证据**:
- `Coordinator._runOne` L209 — `status = 'idle'`（在 agent_complete 事件时）
- 但如果后续没有 `agent_error` 事件，最终 status 就是 `'idle'`（L218 `updateStatus`）
- `'idle'` 不是终态，语义上表示"等待中"

**修复建议**: `agent_complete` 时设置 `status = 'completed'`。

#### 问题 6: AgentTool 后台执行无取消机制

**证据**:
- `AgentTool.mjs` L129-192 — `runInBackground` 启动 fire-and-forget 的 Promise
- 没有返回 AbortController 或 signal
- 没有注册到 SpawnManager 或 ActorRegistry
- `runInBackgroundTask().catch(() => {})` 吞掉了所有错误

**影响**: 
1. 无法取消正在运行的后台子代理
2. 后台子代理对 Coordinator/SpawnManager 不可见
3. 后台子代理的错误被静默吞掉

**修复建议**: 后台执行应通过 SpawnManager 进行，或至少返回 AbortController。

---

### P2 - 资源/性能

#### 问题 7: Coordinator 每次调用都重新加载 AgentLoader

**证据**:
- `Coordinator._resolveAgentDef` L276-277 — 每次调用都 `new AgentLoader()` + `await loader.load()`
- 在 100 个 task 的 batch 中，这意味着 100 次文件系统扫描

**修复建议**: 在 Coordinator 构造函数中加载一次并缓存。

#### 问题 8: SpawnManager 同时维护两套取消机制

**证据**:
- `_cancelSignals` (Map of boolean) — 手动轮询检查
- `_abortControllers` (Map of AbortController) — 标准 abort 机制
- `cancel()` 方法同时操作两者
- `_runOnce` 中既检查 `_isCancelled()`（L76, L98）又处理 `ev.type === 'aborted'`（L109）

**影响**: 两套机制可能不同步，增加维护复杂度。

**修复建议**: 统一使用 AbortController，去掉 `_cancelSignals` Map。

#### 问题 9: Transcript 文件 I/O 无背压控制

**证据**:
- `Coordinator._runOne` L199 — `await appendFile(transcriptPath, ev.data.text, 'utf-8')` 每个 text_delta 都写磁盘
- `SpawnManager._runOnce` L105 — 同样模式
- 高频 streaming 时会产生大量小文件写入

**修复建议**: 使用写缓冲或定期 flush，而非每个 delta 都写入。

---

### P3 - 正确性

#### 问题 10: `resolveAgentRuntime` 中 MODEL_ALIASES 特殊处理逻辑不透明

**证据**:
- `runAgent.mjs:61-62` — 当 `MODEL_ALIASES[agentDef.model]` 存在且没有 explicitProviderKey 且 parent 不是 Anthropic 时，直接返回 parentProvider + parentModel
- 这意味着子代理的 model override 被静默忽略

**影响**: 用户为子代理指定 model 时，可能被意外覆盖为父代理的 model。

#### 问题 11: `runAgentSync` 不传播 abort 事件

**证据**:
- `runAgent.mjs:249-266` — `runAgentSync` 只处理 `text_delta`、`agent_complete`、`agent_error`
- 忽略了 `aborted` 事件 — abort 时返回空 output + 无错误标记

**修复建议**: 检查 `event.type === 'aborted'` 并返回带 `isError: true` 的结果。

#### 问题 12: `Coordinator.runTasks` 输出顺序与输入不一致

**证据**:
- L111-129 — parallel 结果先 push 到 `out`，然后 serial 结果再 push
- 如果输入是 `[serial1, parallel1, serial2]`，输出是 `[parallel1, serial1, serial2]`

**修复建议**: 使用索引映射保持原始顺序。

---

## 三、与 cc-haha / Chovy Code 对比

| 维度 | cc-haha 模式 | 当前实现 | 差距 |
|------|-------------|---------|------|
| 权限继承 | worker 继承 coordinator 权限 | 子代理自建 bypass 权限 | **严重** |
| 取消传播 | AbortController 链式传播 | 两套机制并存 | 中等 |
| 状态机 | created→running→done/failed/cancelled | idle/running/failed/cancelled (无 completed) | 中等 |
| Worker 隔离 | 每个 worker 独立 AbortController | Coordinator 共享一个 signal | 低 |
| 结果聚合 | 按输入顺序返回 | 可能乱序 | 低 |

---

## 四、测试建议

### 缺失的测试场景

1. **权限继承测试**: 验证子代理是否继承父代理的 denyRules
2. **并行任务部分失败**: 一个 worker 抛异常，验证其他 worker 结果不丢失
3. **取消传播**: 父代理 abort 后，验证所有子代理收到 signal
4. **后台 Agent 生命周期**: 验证后台 Agent 完成/失败/取消的状态转换
5. **状态机终态**: 验证成功完成的 actor 最终状态为 `'completed'` 而非 `'idle'`
6. **AgentTool signal 传递**: 验证 `context.signal` 被传递给 `runAgentSync`
7. **Coordinator 输出顺序**: 验证 mixed parallel/serial 任务的输出顺序

### 建议的测试文件

```
src/swarm/__tests__/Coordinator.test.mjs     — 补充并行失败、取消传播测试
src/actor/__tests__/SpawnManager.test.mjs    — 补充状态机终态、内存清理测试
src/agents/__tests__/runAgent.test.mjs       — 新增权限继承、abort 传播测试
src/tools/__tests__/AgentTool.test.mjs       — 新增后台执行、signal 传递测试
```

---

## 五、优先修复路线

1. **立即** (P0): 子代理默认权限从 `bypass` 改为 `auto`，传递父级 PermissionContext
2. **短期** (P1): 统一状态机终态，修复 Coordinator 并行任务错误处理
3. **中期** (P2): 合并 SpawnManager 双重取消机制，添加 AgentLoader 缓存
4. **长期** (P3): 修复 model alias 静默覆盖，保持输出顺序[90m
  in:0 / out:0 / ctx:11%
[0m
