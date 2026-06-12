# Goal / Dream / Distill �?设计规范

## [S1] 问题

当前系统缺少�?- 停止条件机制（无法设定目标并自动判断是否完成�?- 知识提取（无法从会话历史中提取持久知识）
- 工作流打包（无法发现并打包重复工作流�?
## [S2] 解决方案

参�?MiMo-Code 项目，实现三个功能：

### 文件结构

```
src/goal/
├── GoalManager.mjs       # Goal 管理�?└── index.mjs

src/dream/
├── DreamManager.mjs      # Dream 管理�?└── index.mjs

src/distill/
├── DistillManager.mjs    # Distill 管理�?└── index.mjs

src/tools/
├── GoalTool.mjs          # Goal 工具
├── DreamTool.mjs         # Dream 工具
└── DistillTool.mjs       # Distill 工具
```

## [S3] Goal 系统

### 数据模型

```javascript
{
  sessionId: 'ses_abc123',
  condition: '所有测试通过',
  react: 0,                    // 裁判重新进入次数
  createdAt: 1686480000000,
}
```

### 裁判系统

```javascript
// src/goal/JudgeSystem.mjs
export class JudgeSystem {
  constructor(llmClient) {
    this.llmClient = llmClient
  }

  async evaluate({ condition, transcript }) {
    // 使用独立模型评估对话内容
    // 返回 { ok: boolean, impossible?: boolean, reason: string }
  }
}
```

### Goal 工具

```
goal set "条件"        # 设置停止条件
goal get               # 获取当前条件
goal clear             # 清除条件
goal evaluate          # 评估是否满足
```

## [S4] Dream 系统

### 工作流程

1. **Phase 0 - 定位数据** �?搜索记忆文件和数据库
2. **Phase 1 - 定向** �?读取当前项目记忆和检查点
3. **Phase 2 - 收集** �?从记忆文件提取候选知�?4. **Phase 3 - 验证** �?对照原始轨迹验证
5. **Phase 4 - 整合** �?编辑项目记忆
6. **Phase 5 - 清理** �?删除过时条目

### Dream 工具

```
dream                    # 运行 Dream 流程
dream status             # 查看状�?```

## [S5] Distill 系统

### 工作流程

1. **Phase 0 - 定位数据** �?搜索记忆和数据库
2. **Phase 1 - 盘点现有资产** �?检查已有技�?命令
3. **Phase 2 - 发现重复工作�?* �?从记忆中发现模式
4. **Phase 3 - 对照验证** �?对照原始轨迹确认
5. **Phase 4 - 短名�?* �?生成候选列�?6. **Phase 5 - 选择最小形�?* �?skill/subagent/command
7. **Phase 6 - 创建验证** �?创建并验证资�?
### Distill 工具

```
distill                  # 运行 Distill 流程
distill status           # 查看状�?```

## [S6] 文件变更

| 文件 | 变更 |
|------|------|
| `src/goal/GoalManager.mjs` | **新建** �?Goal 管理 |
| `src/goal/JudgeSystem.mjs` | **新建** �?裁判系统 |
| `src/dream/DreamManager.mjs` | **新建** �?Dream 管理 |
| `src/distill/DistillManager.mjs` | **新建** �?Distill 管理 |
| `src/tools/GoalTool.mjs` | **新建** �?Goal 工具 |
| `src/tools/DreamTool.mjs` | **新建** �?Dream 工具 |
| `src/tools/DistillTool.mjs` | **新建** �?Distill 工具 |
| `src/tools/index.mjs` | 注册新工�?|

## [S7] 测试策略

- Goal 管理器测�?- 裁判系统测试
- Dream 管理器测�?- Distill 管理器测�?- 工具测试
- 集成测试
