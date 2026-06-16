# 常见问题

Languages: [English](faq.md) | **简体中文**

- **`No API key configured`**：在 `.env` 中至少配置一个 `*_API_KEY`，
  或者通过 `--model <provider/model>` 指定一个已配置的服务商。
- **`Chovy TUI requires an interactive TTY.`**：stdin 被管道接管或运行在
  非 TTY 环境。可用 `--print-providers` / `--print-config` 做无界面探查，
  或在真实终端中运行。
- **`dist/tui/index.mjs missing`**：执行一次 `npm run build`，或不要加
  `--no-build`。
- **Windows 出现 EBUSY / sqlite 锁**：关闭其他指向同一
  `<cwd>/.chovy/memory/` 的 Chovy 实例。SQLite 使用 WAL，`*.db-wal`
  与 `*.db-shm` 是正常侧写。
- **服务商持续 5xx**：默认 `CHOVY_PROXY=1` 会在首字 token 前切换；
  流式中断后不会自动重试。
- **找不到 `rg` / `grep`**：Grep 会回落到有界 JS 扫描；建议安装 ripgrep。
- **TUI 出现乱码**：把终端切到 UTF-8（Windows 下 `chcp 65001`）。
- **子 Agent 卡死**：在 TUI 取消或发送 SIGINT；SpawnManager 会传播中断
  并清理子进程。

漏洞报告请使用本仓库的 GitHub Security Advisories。
