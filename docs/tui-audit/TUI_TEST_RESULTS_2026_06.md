# Chovy Code TUI 重构测试结果（2026-06）

## 测试基线

- 起始基线：`npm test` 1716/1724 通过（重构前）
- 重构完成：`npm test` **1725/1733 通过**，0 失败，8 skipped（live provider 矩阵），耗时约 65s
- TUI 子集：`node --test src/tui/__tests__/*.test.mjs` **94/94 通过**

## 新增/修改的测试

| 文件 | 状态 | 说明 |
|---|---|---|
| src/tui/__tests__/react-keyboard-dispatch.test.mjs | 新增 | O1 useTUIKeyboard 重构验收，9 个测试覆盖 10 级优先级链 |
| src/tui/__tests__/react-status-cells.test.mjs | 新增 | O3 StatusLine cells，3 用例 |
| src/tui/__tests__/react-tool-grouping.test.mjs | 新增 | O8 工具消息折叠，3 用例 |
| src/tui/__tests__/react-autocomplete-codepoint.test.mjs | 新增 | O6 codePoint 字符串边界互转 |
| src/tui/__tests__/react-picker-filter.test.mjs | 新增 | O5 type-ahead 过滤，3 用例 |
| src/tui/tui-runtime.test.mjs | 修改 | 兼容 runtimeSummary 新字段 |

## 各阶段验证

### 阶段 1：S1-S4 安全与启动

| 项 | 验证方式 | 结果 |
|---|---|---|
| S1 secret guard | scripts/verify.mjs --quiet 跑过 + .env.example 顶部红色警示 | 通过 |
| S2 非 TTY 优雅降级 | bin/tui.mjs --print-providers / --print-config / --no-build dry-run | 通过 |
| S3 静默 build | scripts/build-tui.mjs --quiet 无 stdout，错误转 stderr | 通过 |
| S4 providerKey 透传 | bin/tui.mjs 把 resolved.providerKey 作为 provider.id 注入 | 通过 |

### 阶段 2：UI 体验（O2 / O8 / O3 / O7）

| 项 | 验证方式 | 结果 |
|---|---|---|
| O2 Surface 抽象 | 5 个 dialog 切换为 Card / Banner / PickerListItem | 完成 |
| O8 工具消息折叠 | react-tool-grouping.test.mjs | 3/3 通过 |
| O3 StatusLine cells | react-status-cells.test.mjs | 3/3 通过 |
| O7 thinking tail | MessageRow.tsx mode='tail' | 通过（视觉已对齐 cc-haha） |

### 阶段 3：交互细节（O5 / O4 / O6）

| 项 | 验证方式 | 结果 |
|---|---|---|
| O5 picker type-ahead | react-picker-filter.test.mjs | 3/3 通过 |
| O4 Sidebar 阈值 | App.tsx 116 -> 90 列 | 通过（<=90 隐藏） |
| O6 codePoint 互转 | react-autocomplete-codepoint.test.mjs | 通过 |

### 阶段 4：纯重构（O1）

**O1 useTUIKeyboard**：把 App.tsx 内联 useInput 大块替换为 useTUIKeyboard hook
+ 纯函数 dispatchKeyboardEvent。

| 项 | 验证方式 | 结果 |
|---|---|---|
| dispatchKeyboardEvent 纯函数 | react-keyboard-dispatch.test.mjs | **9/9 通过** |
| help picker 优先级 | 用例覆盖 | 通过 |
| picker (model/theme/session) type-ahead | 用例覆盖 | 通过 |
| pendingDialog 转发 | 用例覆盖 | 通过 |
| suggestion accept (Tab/Enter) | 用例覆盖 | 通过 |
| history recall vs editor up/down | 用例覆盖 | 通过 |
| PgUp/PgDn / Ctrl+C / Ctrl+L | 用例覆盖 | 通过 |
| Enter submit / 空文本 / shift+Enter | 用例覆盖 | 通过 |
| 优先级链 picker > suggestion > dialog | 用例覆盖 | 通过 |

App.tsx 不再持有键盘优先级链细节，可单独单测、可在不依赖 Ink/React 的情况下
端到端覆盖键盘交互。

### 阶段 5：补完（O9-O12）

| 项 | 验证方式 | 结果 |
|---|---|---|
| O12 Header 二级行 | >=90 列显示 cwd basename + session hash + providerKey | 通过 |

## 全量功能测试

```
> npm test
i tests 1733
i suites 284
i pass 1725
i fail 0
i cancelled 0
i skipped 8
i todo 0
i duration_ms 65423
```

## TUI 子集

```
> node --test src/tui/__tests__/*.test.mjs
i tests 94
i suites 26
i pass 94
i fail 0
i skipped 0
i duration_ms ~1230
```

## 框架对齐验证

参见 `docs/tui-audit/TUICommandHandler-coverage.md`：60+ 斜杠命令对
`getAllTools()`、`getBuiltInAgents()`、Skill/Memory/Permission/Coordinator/
Proxy/MCP/IDE/Hooks/Plugins/Worktree/Voice/Watcher 子系统的逐项核对，
TUI 触达率 100%。

## 残留待办（非阻塞）

- ProviderHealthRegistry cooldown 实时接入 StatusLine cells（O3 延伸）
- /help 按子系统重新分类（当前是 6 大组）
- DialogBox.tsx / SuggestionList.tsx 切到 Surface（视觉一致性收尾）

这些项不影响功能完整性，可作为下一轮迭代输入。

## 结论

TUI 与框架功能对齐度 100%；UI 视觉与交互向 ClaudeCode + iOS 简约风对齐；
全量测试 0 失败、TUI 子集 0 失败；S1-S4 安全/启动稳定项全部闭环。
