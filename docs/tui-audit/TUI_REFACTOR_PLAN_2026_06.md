# Chovy Code TUI 分步重构 / 优化执行计划（2026-06）

目标：在不破坏现有 1705 个测试基线的前提下，按优先级落地 `TUI_AUDIT_2026_06.md` 中的发现，最终对标 ClaudeCode（cc-haha）成熟体验。

## 阶段 0：基线

- [x] `npm test` 全绿（1705/1713）
- [x] `bin/tui.mjs --help` 正常
- [x] dist 已构建
- [x] 清理上一轮调试残留（tmp_*）

## 阶段 1：安全与发布闸（S1-S4）

1. **S1 secret deny-list**
   - `scripts/verify.mjs` 新增 `validateLocalEnvNotShipped()`：扫 `.env` 是否含真值 + 在 `package.json.files` 中可被 `npm pack` 打包；命中即 fail。
   - `src/tui/runtime/TUIRuntime.mjs#loadTUIEnv()`：发现真 .env 后控制台首次打印一行 `[chovy] local secrets loaded from <path>`（不打印值）。
   - 测试：`scripts/__tests__/verify-secret-guard.test.mjs`（mock 临时 .env，断言报错文本）。

2. **S2 非 TTY 优雅降级 + dry-run**
   - `bin/tui.mjs` 顶部：`if (!process.stdin.isTTY) { 输出关键启动信息并 exit 0 }`。
   - 新增 `--print-config`、`--print-providers`：脱离 React 渲染调用 `loadConfig` / `findConfiguredProvider`。
   - 测试：`bin/__tests__/tui-cli-dryrun.test.mjs` 用 spawn 验证。

3. **S3 静默 build + --no-build**
   - `scripts/build-tui.mjs`：默认仅在错误时输出，stdout 静默，stderr 仅打错误。
   - `bin/tui.mjs`：`--no-build` 跳过 ensureBuiltDist；缺 dist 时直接报清晰错误并退出。
   - 测试：`scripts/__tests__/build-tui-quiet.test.mjs`。

4. **S4 providerKey 透传**
   - `bin/tui.mjs`：`provider: { ...resolved.provider, id: resolved.providerKey }`。
   - `src/tui/react/types.ts` / `useChovyEngine.ts`：在 RuntimeInfo 增加 `providerKey`，沿到 StatusLine/Sidebar。
   - `src/tui/react/statusLine.ts`：name 后缀 `[key]` 当宽度允许。
   - 测试：扩展 `src/tui/react/statusLine.test.ts`（如已有），断言 `providerKey` 渲染。

## 阶段 2：UI 体验（O2 / O8 / O3 / O7）

5. **O2 Surface 抽象**
   - 新增 `src/tui/react/components/Surface.tsx` 暴露 `Card`、`Banner`、`Divider`、`PickerListItem`。
   - `Card`：圆角 + brand border + paddingX/Y 默认值；危险态接收 `tone="danger"`。
   - 改造 `HelpDialog`、`ThemeDialog`、`ModelDialog`、`SessionListDialog`、`ConfirmDialog` 内层使用 `Card`/`PickerListItem`。
   - 测试：`src/tui/react/__tests__/Surface.test.tsx`（节点存在 + 颜色映射）。

6. **O8 工具消息折叠**
   - 在 `MessageList.tsx` 渲染前对 `messages` 做相邻 `kind === 'tool'` 折叠：超过 1 条聚合成 `GroupedToolMessage`。
   - 暴露分组阈值（默认 2）允许在 props 覆盖。
   - 测试：`src/tui/react/__tests__/messageGrouping.test.ts`（纯函数 `groupAdjacentTools`）。

7. **O3 StatusLine 信息密度**
   - `statusLine.ts`：新增 `cells: StatusCell[]`（model/provider/mode/ctx/in/out/cost/tier/cooldown），按宽度依次保留。
   - StatusLine 组件读 cells 渲染。
   - 测试：扩展现有 statusLine 单测。

8. **O7 历史 thinking tail**
   - `MessageRow.ThinkingContent` 走 `mode: 'tail'`，与 live 一致。
   - 测试：在 `MessageRow` 单测里补一个 `kind: 'thinking'` 用例。

## 阶段 3：交互细节（O5 / O4 / O6）

9. **O5 picker type-ahead**
   - 在 `App.tsx` picker 分支引入 `pickerQuery` 状态：可见字符按下追加，Backspace 删除。
   - 各 picker 接收 `query` props，用前缀/包含过滤；选中索引在过滤后空间内 clamp。
   - 测试：`autocomplete.test.ts` 同级位置加 `pickerFilter.test.ts`。

10. **O4 Sidebar ≥90 列**
    - `App.tsx` 改 `width >= 90`；同时 sidebar 宽度公式更稳健。

11. **O6 codePoint 一致**
    - `acceptSuggestion`：trigger 与 input 都按 codePoint 处理；增加 helper `replaceCodePointRange`。
    - 测试：补一例多字节字符 trigger。

## 阶段 4：补完（O1 / O9-O12）

12. **O9 命令前置检查**
    - `TUICommandHandler` 在 `/voice`、`/lsp`、`/mcp connect` 前检查依赖；缺失立即 toast。

13. **O10 关闭顺序**
    - `TUIRuntime.close()`：先 `controlServer.stop({ flush: true })`，再 engine close，再 plugin runtime。

14. **O11/O12 Surface 收尾、Header 二级信息行**
    - 在 ≥90 列时显示 `cwd · git branch`。

15. **O1 useTUIKeyboard 抽象**
    - 新 `src/tui/react/hooks/useTUIKeyboard.ts`，按 picker > dialog > suggestion > history > shortcut > input 顺序。
    - `App.tsx` 仅在 hook 之外组合 props。
    - 测试：纯函数 `dispatchKeyboard()` 单测覆盖优先级。

## 阶段 5：验证

- 每阶段：`node --test` 跑相关 `*.test.mjs`。
- 全量：`npm test`（不允许下降）。
- 实测：手动 `node bin/tui.mjs --print-providers` / `--print-config` / `--help` / `-m glm-4-plus`。

## 风险与缓解

- TSX 改动需触发 `scripts/build-tui.mjs` 重新打包到 `dist/tui/index.mjs`；构建失败将阻塞 TUI 启动。每阶段结尾跑一次 build-tui 校验。
- React/Ink 重渲染：抽 hook 时用 `useCallback`/`useMemo` 控稳定性。
- 多字节修复需保证已有英文/ASCII 路径不回归（autocomplete.test 已覆盖）。

## 交付映射

| 交付物 | 文档/产物 |
|--------|-----------|
| 1. 审计报告 | `docs/tui-audit/TUI_AUDIT_2026_06.md` |
| 2. 执行计划 | 本文档 |
| 3. 优化代码 | 阶段 1-4 中所列文件改动 |
| 4. 测试结果 | `docs/tui-audit/TUI_TEST_RESULTS_2026_06.md` + `npm test` 输出尾部 |
