# 记忆系统增强 �?设计规范

## [S1] 问题

现有记忆系统只支持简单的 SQLite 存储�?Markdown 文件，缺少：
- FTS5 全文搜索（当前使�?LIKE 查询，效率低�?- 会话检查点（无法保存和恢复会话状态）
- 临时笔记区（agent 无法记录临时想法�?- 任务进展追踪（缺少逐任务日志）
- 记忆范围和类型分�?
## [S2] 解决方案

参�?MiMo-Code 项目，扩展现有系统：

### 文件结构

```
.claude/memory/
├── global/
�?  └── MEMORY.md              # 全局用户偏好
├── projects/
�?  └── {project_hash}/
�?      └── MEMORY.md          # 项目特定知识
├── sessions/
�?  └── {session_id}/
�?      ├── checkpoint.md      # 会话检查点
�?      ├── notes.md           # 临时笔记
�?      └── tasks/
�?          └── {task_id}/
�?              └── progress.md # 任务进展
```

## [S3] FTS5 全文搜索

### 数据库表

```sql
CREATE TABLE IF NOT EXISTS memory_index (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  last_indexed_at INTEGER NOT NULL
)

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  path,
  scope,
  scope_id,
  type,
  body,
  content='memory_index',
  content_rowid='id'
)
```

### 记忆范围（Scope�?
- `global` �?跨项目用户偏�?- `projects` �?项目特定知识
- `sessions` �?会话特定数据（检查点、笔记）
- `cc` �?Claude Code 兼容

### 记忆类型（Type�?
- `memory` �?项目记忆（MEMORY.md�?- `checkpoint` �?会话检查点
- `progress` �?任务进展
- `notes` �?临时笔记
- `free` �?自由格式

### 搜索算法

1. 使用 FTS5 MATCH 查询
2. BM25 排序（分数越低越好，转换为越高越好）
3. 支持范围过滤（scope、scope_id、type�?4. 相对分数过滤（丢弃低于最高分 15% 的结果）

## [S4] 检查点系统

### 检查点格式

```markdown
# Session Checkpoint

## Active Intent
[当前正在做什么]

## Next Action
[下一步计划]

## Directives
[重要规则和约束]

## Task Tree
[任务分解和状态]

## Current Work
[当前工作细节]

## Files
[相关文件列表]

## Learnings
[学到的经验]

## Errors
[遇到的错误]

## Live Resources
[活跃资源链接]

## Design Decisions
[设计决策]

## Open Notes
[未完成的笔记]
```

### 工具

- `CheckpointSave` �?保存当前状态到检查点
- `CheckpointLoad` �?加载最近的检查点

## [S5] 笔记系统

### 文件

`.claude/memory/sessions/{session_id}/notes.md`

### 工具

- `NoteWrite` �?写入笔记（追加模式）
- `NoteRead` �?读取笔记内容
- `NoteClear` �?清空笔记

### 行为

- 笔记在会话内临时记录
- 会话结束后保留到文件
- 新会话开始时自动清空

## [S6] 任务进展系统

### 文件结构

```
.claude/memory/sessions/{session_id}/tasks/
├── T1/
�?  └── progress.md
├── T2/
�?  └── progress.md
└── ...
```

### 进展格式

```markdown
# Task T1: [任务标题]

## Status: in_progress

## Progress
- [x] Step 1: 完成
- [ ] Step 2: 进行�?- [ ] Step 3: 待开�?
## Notes
[任务相关笔记]

## Decisions
[任务相关决策]
```

### 工具

- `TaskProgress` �?更新任务进展

## [S7] 文件变更

| 文件 | 变更 |
|------|------|
| `src/memory/MemoryStore.mjs` | 添加 FTS5 索引�?reconcile |
| `src/memory/CheckpointManager.mjs` | **新建** �?检查点管理 |
| `src/memory/NotesManager.mjs` | **新建** �?笔记管理 |
| `src/memory/TaskProgressManager.mjs` | **新建** �?任务进展管理 |
| `src/tools/CheckpointSaveTool.mjs` | **新建** �?保存检查点 |
| `src/tools/CheckpointLoadTool.mjs` | **新建** �?加载检查点 |
| `src/tools/NoteWriteTool.mjs` | **新建** �?写入笔记 |
| `src/tools/NoteReadTool.mjs` | **新建** �?读取笔记 |
| `src/tools/TaskProgressTool.mjs` | **新建** �?更新任务进展 |
| `src/tools/MemorySearchTool.mjs` | 升级�?FTS5 搜索 |
| `src/tools/index.mjs` | 注册新工�?|
| `src/query/QueryEngine.mjs` | 加载检查点和笔记到上下�?|

## [S8] 测试策略

- FTS5 搜索测试
- 检查点保存/加载测试
- 笔记写入/读取/清空测试
- 任务进展更新测试
- Reconcile 测试
- 集成测试：完整的记忆流程
