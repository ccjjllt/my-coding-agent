# 子智能体系统 �?设计规范

## [S1] 问题

当前系统缺少�?- 子智能体生成（只能手动调�?AgentTool�?- 生命周期追踪（无法监控子智能体状态）
- 取消机制（无法取消正在运行的子智能体�?- 后台执行（无法并行执行多个子智能体）
- Workflow 框架（无法编排复杂工作流�?
## [S2] 解决方案

参�?MiMo-Code 项目，实现子智能体系统：

### Actor 数据模型

```javascript
{
  sessionId: 'ses_abc123',      // 会话 ID
  actorId: 'explore-1',        // 智能�?ID
  mode: 'subagent',            // peer | subagent | main
  parentActorId: 'main',       // 父智能体 ID
  status: 'running',           // pending | running | idle
  lastOutcome: 'success',      // success | failure | cancelled
  lifecycle: 'ephemeral',      // ephemeral | persistent
  agent: 'Explore',            // 智能体类�?  description: 'Search codebase', // 描述
  contextMode: 'full',         // none | state | full
  background: true,            // 是否后台运行
  tools: ['read', 'glob'],     // 工具白名�?  turnCount: 3,                // 对话轮数
  createdAt: 1686480000000,    // 创建时间
  updatedAt: 1686480001000,    // 更新时间
  completedAt: null,           // 完成时间
}
```

### 任务状态机

```
pending �?running �?idle (success/failure/cancelled)
```

### 文件结构

```
src/actor/
├── ActorStore.mjs         # SQLite 存储
├── ActorRegistry.mjs      # Actor 注册�?├── SpawnManager.mjs       # 生成管理�?└── index.mjs              # 统一导出

src/tools/
├── ActorTool.mjs          # Actor 工具
└── WorkflowTool.mjs       # Workflow 工具
```

## [S3] Actor Registry

### 功能

- `register` �?注册 Actor
- `updateStatus` �?更新状�?- `updateTurn` �?更新轮数
- `get` �?获取 Actor
- `listBySession` �?按会话列�?- `listActive` �?列出活跃 Actor
- `listByParent` �?按父 Actor 列出
- `renderForAgent` �?渲染�?Agent �?- `allocateActorId` �?分配 Actor ID

### 孤儿恢复

启动时将所�?pending/running Actor 标记�?idle + failure�?
### 卡死检�?
�?60 秒扫描一次，超过 5 分钟未更新的 Actor 触发 ActorStuck 事件�?
## [S4] Spawn Manager

### 生成流程

1. 分配 Actor ID
2. 创建子会�?3. 注册 Actor
4. 后台执行（如�?background=true�?
### 取消机制

- 发送取消信�?- 等待 Actor 响应
- 更新状态为 cancelled

## [S5] Actor 工具

### Shell 命令格式

```
actor spawn "description" --type Explore --background
actor list
actor get <actor_id>
actor status <actor_id>
actor cancel <actor_id>
actor wait <actor_id> [--timeout 60000]
```

### JSON 格式

```json
{
  "operation": {
    "action": "spawn",
    "description": "Search codebase",
    "agent_type": "Explore",
    "background": true
  }
}
```

## [S6] Workflow 工具

### 操作

- `run` �?启动工作�?- `status` �?查询状�?- `wait` �?等待完成
- `cancel` �?取消工作�?
## [S7] 文件变更

| 文件 | 变更 |
|------|------|
| `src/actor/ActorStore.mjs` | **新建** �?SQLite 存储 |
| `src/actor/ActorRegistry.mjs` | **新建** �?Actor 注册�?|
| `src/actor/SpawnManager.mjs` | **新建** �?生成管理�?|
| `src/actor/index.mjs` | **新建** �?统一导出 |
| `src/tools/ActorTool.mjs` | **新建** �?Actor 工具 |
| `src/tools/WorkflowTool.mjs` | **新建** �?Workflow 工具 |
| `src/tools/index.mjs` | 注册新工�?|

## [S8] 测试策略

- Actor Store CRUD 测试
- Actor Registry 测试
- Spawn Manager 测试
- Actor 生命周期测试
- 取消机制测试
- 后台执行测试
- Workflow 工具测试
