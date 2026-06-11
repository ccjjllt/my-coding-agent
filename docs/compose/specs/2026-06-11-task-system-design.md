# 树状任务系统 �?设计规范

## [S1] 问题

当前系统缺少�?- 树状任务结构（只有扁平的任务列表�?- 任务状态机（只�?pending/in_progress/done/blocked�?- 任务事件日志
- 与检查点系统的自动联�?
## [S2] 解决方案

参�?MiMo-Code 项目，实现树状任务系统：

### 任务数据模型

```javascript
{
  id: 'T1',                    // 任务 ID (T1, T1.1, T1.2...)
  sessionId: 'ses_abc123',     // 会话 ID
  parentTaskId: null,          // 父任�?ID（支持树状）
  status: 'open',              // open | in_progress | blocked | done | abandoned
  summary: 'Implement FTS5',   // 任务摘要
  owner: 'agent',              // 所有�?  createdAt: 1686480000000,    // 创建时间
  lastEventAt: 1686480000000,  // 最后事件时�?  endedAt: null,               // 结束时间
  cleanupAfter: null,          // 清理时间
}
```

### 任务事件模型

```javascript
{
  id: 1,                       // 事件 ID
  taskId: 'T1',                // 任务 ID
  at: 1686480000000,           // 事件时间
  kind: 'created',             // created | started | blocked | unblocked | done | abandoned | renamed
  summary: 'Task created',     // 事件摘要
}
```

### 任务状态机

```
open �?in_progress �?done
  �?        �?blocked �?unblock �?in_progress
  �?abandoned
```

## [S3] 任务注册�?
### 功能

- `create` �?创建任务（支持父子关系）
- `list` �?列出任务（支持状态过滤、包含终端状态）
- `get` �?获取单个任务
- `start` �?开始任�?- `block` �?阻塞任务
- `unblock` �?解除阻塞
- `done` �?完成任务
- `abandon` �?放弃任务
- `rename` �?重命名任�?- `events` �?获取任务事件历史

### 任务 ID 生成

- 顶层任务：T1, T2, T3...
- 子任务：T1.1, T1.2, T2.1...
- 自动检测同级任务并递增

## [S4] 任务工具

### Shell 命令格式

```
task create "Summary" [--parent T1]
task list [status] [--include-terminal]
task get T1
task start T1
task block T1 "reason"
task unblock T1
task done T1 "summary"
task abandon T1 "reason"
task rename T1 "new summary"
```

### JSON 格式

```json
{
  "operation": {
    "action": "create",
    "summary": "Implement FTS5",
    "parent_id": "T1"
  }
}
```

## [S5] 检查点集成

### 任务进度加载

在上下文重建时自动加载任务进度：

```markdown
## Tasks ledger

- T1 🔄 �?Implement memory system
  - T1.1 �?�?FTS5 search
  - T1.2 🔄 �?Checkpoint system
  - T1.3 🔵 �?Notes system
```

### 预算分配

任务进度占上下文预算�?20%�?
## [S6] 文件变更

| 文件 | 变更 |
|------|------|
| `src/task/TaskRegistry.mjs` | **新建** �?任务注册�?|
| `src/task/TaskStore.mjs` | **新建** �?SQLite 存储 |
| `src/task/index.mjs` | **新建** �?统一导出 |
| `src/tools/TaskTool.mjs` | **新建** �?任务工具 |
| `src/tools/index.mjs` | 注册新工�?|
| `src/context/ContextRebuilder.mjs` | 集成任务进度加载 |

## [S7] 测试策略

- 任务注册�?CRUD 测试
- 任务状态机测试
- 任务事件日志测试
- 树状任务结构测试
- 任务工具测试
- 检查点集成测试
