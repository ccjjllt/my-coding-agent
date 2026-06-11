# My Coding Agent

一个从零实现的 AI 编程助手，参考了 Claude Code 的核心架构。

## 核心模块

| # | 模块 | 文件 | 说明 |
|---|------|------|------|
| 1 | Tool 抽象层 | `src/types/index.mjs` | 统一的工具接口和 `buildTool()` 工厂 |
| 2 | Agent Loop | `src/services/agent-loop.mjs` | 核心 `while(true)` 循环 |
| 3 | API 客户端 | `src/services/api-client.mjs` | 流式调用 Anthropic API |
| 4 | 基础工具集 | `src/tools/` | Bash、FileRead、FileWrite、FileEdit、Glob、Grep |
| 5 | 权限系统 | `src/services/permission.mjs` | allow/deny + 用户确认 |
| 6 | Context 管理 | `src/services/context.mjs` | 消息历史 + 自动压缩 |
| 7 | System Prompt | `src/services/system-prompt.mjs` | 动态构建系统提示词 |
| 8 | 工具编排 | `src/services/tool-orchestration.mjs` | 只读并发 + 写入串行 |
| 9 | 对话管理 | `src/services/conversation-store.mjs` | 对话持久化 + 删除功能 |

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 配置 API Key
cp .env.example .env
# 编辑 .env 填入你的 ANTHROPIC_API_KEY

# 3. 启动交互模式
node bin/agent.mjs chat

# 4. 单次执行
node bin/agent.mjs run "创建一个 hello world 的 Python 文件"
```

## 交互命令

| 命令 | 说明 |
|------|------|
| `/help` | 显示帮助 |
| `/clear` | 清空当前对话 |
| `/history` | 查看对话历史 |
| `/delete <n>` | 删除第 n 轮对话 |
| `/delete-sel` | 交互式选择删除 |
| `/conversations` | 列出所有对话 |
| `/new` | 新建对话 |
| `/save` | 保存对话 |
| `/quit` | 退出 |

## 架构说明

### Agent Loop 核心流程

```
用户输入 → 构建 system prompt + messages → 调用 LLM API (streaming)
   → 如果有 tool_use → 执行工具 → 追加 tool_result → 继续循环
   → 如果没有 tool_use → 返回（完成）
```

### 工具执行策略

- **只读工具** (FileRead, Glob, Grep) → 并发执行
- **写入工具** (FileWrite, FileEdit, Bash) → 串行执行

### Context 管理

当消息 token 总量超过上下文窗口的 80% 时，自动压缩早期对话为摘要。

## 文件结构

```
my-coding-agent/
├── bin/agent.mjs              # CLI 入口
├── src/
│   ├── types/
│   │   ├── index.mjs          # Tool 接口定义
│   │   └── messages.mjs       # 消息类型
│   ├── tools/
│   │   ├── BashTool.mjs       # Shell 命令执行
│   │   ├── FileReadTool.mjs   # 文件读取
│   │   ├── FileWriteTool.mjs  # 文件写入
│   │   ├── FileEditTool.mjs   # 文件编辑
│   │   ├── GlobTool.mjs       # 文件模式匹配
│   │   ├── GrepTool.mjs       # 内容搜索
│   │   └── index.mjs          # 工具注册中心
│   └── services/
│       ├── agent-loop.mjs     # Agent 核心循环
│       ├── api-client.mjs     # API 流式调用
│       ├── context.mjs        # Context 管理
│       ├── permission.mjs     # 权限系统
│       ├── system-prompt.mjs  # System Prompt 构建
│       ├── tool-orchestration.mjs  # 工具编排
│       ├── conversation-store.mjs  # 对话存储
│       └── index.mjs          # 服务导出
├── package.json
├── .env.example
└── README.md
```
