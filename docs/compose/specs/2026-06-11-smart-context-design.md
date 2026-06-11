# 智能上下文管�?�?设计规范

## [S1] 问题

当前系统缺少�?- 自动检查点（需要手动触发）
- 上下文重建（接近上限时无法自动恢复）
- 预算化注入（无法控制注入大小�?
## [S2] 解决方案

参�?MiMo-Code 项目，实现智能上下文管理�?
### 组件架构

```
┌─────────────────────────────────────────────────────────�?�?                   QueryEngine                           �?├─────────────────────────────────────────────────────────�?�? ContextManager                                          �?�? ├── TokenEstimator (4 chars/token)                     �?�? ├── OverflowDetector (压力级别 0-3)                      �?�? ├── AutoCheckpoint (自动保存检查点)                      �?�? ├── ContextRebuild (上下文重�?                          �?�? └── BudgetedInjector (预算化注�?                        �?└─────────────────────────────────────────────────────────�?```

## [S3] Token 估算�?
- 使用简单的 4 字符/token 启发式算�?- 用于估算文本�?token 数量
- 支持批量估算

## [S4] 溢出检测器

### 压力级别

- 0: 正常 (< 50%)
- 1: 低压�?(50-70%)
- 2: 中压�?(70-85%)
- 3: 高压�?溢出 (> 85%)

### 可用 Token 计算

```
usableTokens = contextWindow - outputReserve - compactionBuffer
```

- `contextWindow`: 模型上下文窗口大�?- `outputReserve`: 输出保留 (min(maxOutputTokens, 20000))
- `compactionBuffer`: 压缩缓冲 (20000)

## [S5] 预算化读取器

### 普通读�?
- �?token 预算读取文件
- 超长时按比例截断
- 返回 `{ text, truncated, totalTokens }`

### 分段感知读取

- 解析 markdown 分段�?# 标题�?- 按优先级分配 token 预算
- 保留标题和重要部�?- 超长时截断不重要的段�?
## [S6] 自动检查点

### 触发条件

- �?N 轮对话自动保存（默认 N=5�?- 压力级别达到 2 时强制保�?- 用户手动触发时保�?
### 保存内容

- Active Intent
- Next Action
- Task Tree
- Current Work
- 相关文件

## [S7] 上下文重建器

### 重建流程

1. 加载检查点 (预算: 30%)
2. 加载项目记忆 (预算: 25%)
3. 加载任务进展 (预算: 20%)
4. 加载笔记 (预算: 10%)
5. 保留近期消息 (预算: 15%)

### 输出格式

```markdown
The following blocks are auto-loaded from your session memory.

## Tasks ledger
[任务列表]

## Session checkpoint
[检查点内容]

## Project memory
[项目记忆]

## Session notes
[笔记]

## Recent context
[近期消息摘要]
```

## [S8] 预算化注入器

### 注入策略

1. 按优先级排序各部�?2. 依次注入直到达到预算上限
3. 超出时截断不重要部分
4. 返回注入结果和使用情�?
### 优先�?
1. 检查点 (最�?
2. 项目记忆
3. 任务进展
4. 笔记
5. 近期消息 (最�?

## [S9] 文件变更

| 文件 | 变更 |
|------|------|
| `src/context/TokenEstimator.mjs` | **新建** �?Token 估算 |
| `src/context/OverflowDetector.mjs` | **新建** �?溢出检�?|
| `src/context/BudgetedReader.mjs` | **新建** �?预算化读�?|
| `src/context/AutoCheckpoint.mjs` | **新建** �?自动检查点 |
| `src/context/ContextRebuilder.mjs` | **新建** �?上下文重�?|
| `src/context/BudgetedInjector.mjs` | **新建** �?预算化注�?|
| `src/context/index.mjs` | **新建** �?统一导出 |
| `src/query/QueryEngine.mjs` | 集成上下文管�?|

## [S10] 测试策略

- Token 估算器测�?- 溢出检测器测试
- 预算化读取器测试（普�?分段感知�?- 自动检查点测试
- 上下文重建器测试
- 预算化注入器测试
- 集成测试：完整的上下文管理流�?