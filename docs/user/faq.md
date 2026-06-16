# FAQ

Languages: **English** | [简体中文](faq.zh-CN.md)

- **`No API key configured`** — set at least one `*_API_KEY` in `.env`, or
  pass `--model <provider/model>` matching a configured provider.
- **`Chovy TUI requires an interactive TTY.`** — use `--print-providers` /
  `--print-config` for headless inspection, or run inside a real terminal.
- **`dist/tui/index.mjs missing`** — run `npm run build` once, or remove
  `--no-build`.
- **Windows EBUSY / sqlite locks** — close any other Chovy instance pointing
  at the same `<cwd>/.chovy/memory/`. SQLite uses WAL; `*.db-wal` and
  `*.db-shm` are normal sidecars.
- **Provider keeps returning 5xx** — `CHOVY_PROXY=1` (default) fails over
  before the first token. After-stream errors are not retried automatically.
- **`rg` / `grep` not found** — Grep falls back to a bounded JS scan. Install
  ripgrep for best speed.
- **Mojibake in TUI** — set the terminal to UTF-8 (`chcp 65001` on Windows).
- **Sub-agent stuck** — cancel from the TUI or send SIGINT; SpawnManager
  propagates abort and cleans up child processes.

For security reports, use GitHub Security Advisories on this repo.
