<p align="center">
  <img src="assets/mascots/chovy-idle.gif" width="160" alt="Chovy Code"/>
</p>

<h1 align="center">Chovy Code</h1>

<p align="center">
  <strong>English</strong> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  A pure-JavaScript, terminal-first coding agent: multi-provider LLMs, tool
  orchestration, fine-grained permissions, persistent memory, sub-agents, and
  a React/Ink TUI.
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> -
  <a href="#requirements">Requirements</a> -
  <a href="#quick-start">Quick Start</a> -
  <a href="#configuration">Configuration</a> -
  <a href="#features">Features</a> -
  <a href="#provider-matrix">Providers</a> -
  <a href="#cli-reference">CLI</a> -
  <a href="#troubleshooting">FAQ</a> -
  <a href="#contributing">Contributing</a>
</p>

---

## Screenshots

<p align="center">
  <img src="photo/tui_1.png" width="800" alt="Chovy Code TUI - Chat View"/>
</p>

<p align="center">
  <img src="photo/tui_2.png" width="800" alt="Chovy Code TUI - Tool Execution"/>
</p>

---

## Why Chovy Code

- **Single binary, single screen.** One full-screen terminal UI runs every
  workflow: chat, tool calls, sub-agents, memory, multi-agent orchestration.
- **Pure ESM JavaScript.** No TypeScript compile step. Editor type-checking
  via JSDoc + tsconfig.json only.
- **Multi-provider out of the box.** Anthropic, MiMo (Anthropic & OpenAI
  compatible), DeepSeek, GLM, Kimi, MiniMax. Auto fail-over within a protocol
  family.
- **Six-layer permission system.** Tool rules, mode filter, mode coercion,
  auto classifier, user prompt, final render. Plan / Auto / Accept-Edits /
  Bypass / DontAsk modes.
- **Persistent memory & skills.** SQLite + FTS5 cross-session memory, skill
  registry, hierarchical compaction, auto Dream / Distill consolidation.
- **Multi-agent built in.** Coordinator dispatches up to 100 worker tasks;
  Arbitrator aggregates with a judge model; tier-based model router.

---

## Requirements

- Node.js 20.x or newer
- npm 10+
- macOS / Linux / Windows 10+
  (Windows uses Git Bash, cmd.exe, or PowerShell; override via CHOVY_SHELL)
- At least one provider API key

Optional:

- Git (used for /diff, commit metadata, formatter discovery)
- VS Code (the bundled adapter at sdks/vscode/)

---

## Quick Start

### Install from source

```bash
git clone https://github.com/<your-org>/chovy-code.git
cd chovy-code
npm install
cp .env.example .env       # then set at least one API key
npm run build              # bundles dist/tui/index.mjs
node bin/tui.mjs
```

### Install from npm

```bash
npm install -g chovy-code
chovy            # full-screen TUI
chovycode        # alias
cc               # short alias
```

### One-shot run

```bash
node bin/tui.mjs --model minimax/MiniMax-M2.7
node bin/tui.mjs --mode build --permission acceptEdits ./your/project
node bin/tui.mjs --port 27654         # editor bridge mode
```

If `dist/tui/index.mjs` is missing, `bin/tui.mjs` rebuilds it via
`scripts/build-tui.mjs`. Pass `--no-build` to disable that fallback.

---

## Configuration

Two surfaces: `.env` (secrets + flags) and `chovy.json` (per-project defaults).

### `.env`

Every provider key is optional; empty providers are skipped. Set one of:

```dotenv
ANTHROPIC_API_KEY=
DEEPSEEK_API_KEY=
GLM_API_KEY=
KIMI_API_KEY=
MINIMAX_API_KEY=
MIMO_API_KEY=

# Optional gateway/proxy base URLs (one per provider)
ANTHROPIC_BASE_URL=
DEEPSEEK_BASE_URL=
GLM_BASE_URL=
KIMI_BASE_URL=
MINIMAX_BASE_URL=
MIMO_BASE_URL=
```

`.env` is git-ignored. `.env.example` is the canonical placeholder file and is
enforced by `npm run verify` (no real secrets allowed).

### `chovy.json`

```json
{
  "model": "minimax/MiniMax-M2.7",
  "default_agent": "build",
  "permissionMode": "default",
  "theme": "terminal",
  "enabled_providers": null,
  "disabled_providers": null
}
```

Inspect the resolved config without entering the TUI:

```bash
node bin/tui.mjs --print-config
node bin/tui.mjs --print-providers
```

### Behavior flags

All optional. Defaults shown.

| Flag | Default | Effect |
|---|---|---|
| `CHOVY_PROXY` | `1` | Engine-level provider fail-over (5xx / 429 / network -> next provider) |
| `CHOVY_SWARM_CONCURRENCY` | `24` | Coordinator worker concurrency (cap 100) |
| `CHOVY_ARBITRATE` | `1` | Arbitrator judge-model aggregation |
| `CHOVY_AUTOROUTE` | `1` | Multi-tier model routing (cheap / standard / strong / verify) |
| `CHOVY_MEMORY_SEARCH` | `fts` | `fts` SQLite FTS5 or `like` substring scan |
| `CHOVY_RECALL_LLM` | `1` | LLM-based memory recall selection |
| `CHOVY_DISABLE_RECALL` | unset | Set `1` to disable per-turn recall |
| `CHOVY_CHECKPOINT_EVERY` | `5` | Session checkpoint cadence (turns) |
| `CHOVY_AUTO_DREAM` | `1` | Auto Dream every 8 turns |
| `CHOVY_AUTO_DISTILL` | `1` | Auto Distill every 16 turns |
| `DISABLE_AUTO_COMPACT` | unset | Disable auto-compaction |
| `CHOVY_TUI_DIFF` | `1` | Rich edit diff rendering |
| `CHOVY_TUI_RICH_RESULTS` | `1` | Structured tool-result rendering |
| `CHOVY_TUI_MARKDOWN` | `1` | Minimal Markdown rendering |
| `CHOVY_PATTERN_RECALL` | `1` | Cross-session reusable code-pattern recall |
| `CHOVY_COORDINATOR_MODE` | unset | Phased orchestrator prompt (Research -> Synthesize -> Implement -> Verify) |
| `CHOVY_LIVE_TEST` | unset | Run paid live integration tests under `src/__tests__/live/` |

---

## Features

### Engine

- **QueryEngine** (`src/query/QueryEngine.mjs`): 5-layer system prompt
  (override -> coordinator -> agent -> custom -> default), streaming via
  `streamWithProvider()`, tool batching via `runTools()` (read-only parallel,
  write serial), threshold-based auto compaction.
- **AgentLoop** (`src/services/agent-loop.mjs`): compatibility loop reused by
  sub-agents to share the same provider/parser path.
- **Protocol Proxy** (`src/proxy/`): bidirectional Anthropic <-> OpenAI
  conversion plus a same-protocol fail-over chain. Cool-down 30s base,
  exponential up to 5 min.

### Tool System

All tools share the `buildTool()` factory and expose `isReadOnly`,
`isDestructive`, `checkPermission`. Built-in tools include:

- `Bash`: argv-based shell execution, output truncation, signal-aware abort.
- `FileRead` / `FileWrite` / `FileEdit`: atomic writes, binary rejection,
  path safety, size caps.
- `NotebookEdit`: `.ipynb`-only, atomic, size capped.
- `Glob` / `Grep`: workspace-contained roots, result/length caps, JS fallback
  when `rg`/`ag`/`grep` is missing.
- `WebFetch` / `WebSearch`: HTTPS-only, private/local host & DNS rejection,
  redirect target validation, response byte caps.
- `Agent`: sync/background sub-agent launcher.
- `Compose`: multi-step composition tool.
- `LSP`, `TodoWrite`, `AskUserQuestion`, `Memory`, `Skill`, `PatternRecall`,
  `Coordinator`, ...

Tool registry: `src/tools/index.mjs::getAllTools()`.

### Permission Modes

| Mode | Use case |
|---|---|
| `default` | Ask before every destructive action |
| `acceptEdits` | Auto-approve approved edit flows; still enforces path safety |
| `plan` | Read-only planning; writes blocked |
| `auto` | Whitelist + read-only + circuit breaker |
| `dontAsk` | Never prompt; ambiguous actions deny |
| `bypassPermissions` | Trusted local workflows only (alias `bypass`, `--dangerously-skip-permissions`) |

Switch at launch via `--permission acceptEdits` or live in TUI via `/mode`.

### Sub-Agents

`general-purpose`, `Explore`, `Plan`, `verification`, `chovy-code-guide`,
plus user-defined types under `<cwd>/.chovy/agents/*.md`.

### Multi-Agent Swarm

- `src/swarm/Coordinator.mjs` dispatches up to 100 worker tasks (read-only
  parallel, writes serial).
- `src/swarm/Arbitrator.mjs` aggregates worker outputs via a judge model into
  `{decision, confidence, synthesis, contributions, dissent}`.
- `src/services/model-router.mjs` routes by tier: `cheap-explore`,
  `standard`, `strong-reason`, `verify`.

### Memory & Context

- SQLite-backed cross-session memory with FTS5 (`src/memory/MemoryStore.mjs`).
- Multi-level compaction: `partialCompact`, `microCompact`, `snipCompact`,
  `autoCompact`, `hierarchicalCompact`.
- Team memory under `<cwd>/.chovy/memory/team/` with multi-layer secret guard.
- Auto Dream (every 8 turns) and Auto Distill (every 16 turns) consolidate
  into `MEMORY.md` / `SKILL.md`.

### Skills

Bundled + project skills (`.chovy/skills/`), conditional activation
(`paths:` glob), nested discovery, `lazy:` loading.

### Editor Bridge

`node bin/tui.mjs --port 27654` exposes a localhost-only control surface:

```
GET  http://localhost:27654/app
POST http://localhost:27654/tui/append-prompt
```

```json
{ "text": "In @src/app.mjs#L12-L20", "submit": false }
```

A first-party VS Code adapter lives in `sdks/vscode/`.

---

## Provider Matrix

| Provider | Protocol | Env var | Sample model id |
|---|---|---|---|
| `anthropic` | Anthropic | `ANTHROPIC_API_KEY` | `anthropic/claude-sonnet-4-20250514` |
| `mimo_anthropic` | Anthropic-compatible | `MIMO_API_KEY` | `mimo_anthropic/mimo-v2.5-pro` |
| `mimo` | OpenAI-compatible | `MIMO_API_KEY` | `mimo/mimo-v2.5-pro` |
| `deepseek` | OpenAI-compatible | `DEEPSEEK_API_KEY` | `deepseek/deepseek-chat` |
| `glm` | OpenAI-compatible | `GLM_API_KEY` | `glm/glm-4.5` |
| `kimi` | OpenAI-compatible | `KIMI_API_KEY` | `kimi/kimi-k2` |
| `minimax` | OpenAI-compatible | `MINIMAX_API_KEY` | `minimax/MiniMax-M2.7` |

Provider resolution order (`src/services/providers.mjs::resolveProvider`):

1. Explicit `provider/model` form.
2. Bare model name -> keyword match (`mimo` defaults to the validated MiMo
   Anthropic-compatible endpoint).
3. First env-configured provider when nothing is specified.

Add a self-hosted gateway by setting `<PREFIX>_BASE_URL` (e.g.
`ANTHROPIC_BASE_URL=https://your-gateway`).

Provider fail-over (default ON): on a transient 5xx / 429 / network error
**before** the first streamed token, the proxy marks the provider as cooled
down and routes to the next same-protocol provider. Set `CHOVY_PROXY=0` to
disable.

---

## CLI Reference

```text
chovy [path]                      Open project at <path> (default: cwd)
  -m, --model <id>                provider/model selector
  --mode <build|plan|...>         work mode
  --permission <mode>             permission mode
  --port <num>                    editor bridge port
  --no-build                      skip auto rebuild of dist/tui
  --print-providers               list configured providers and exit
  --print-config                  print resolved config and exit
  --help                          show full help
  --dangerously-skip-permissions  alias for bypassPermissions
```

Installed bins: `chovy`, `chovycode`, `cc`.

## Slash Commands (in TUI)

| Command | Effect |
|---|---|
| `/help` | Built-in command reference |
| `/mode` | Switch work mode |
| `/permission` | Switch permission mode |
| `/model` | Switch model |
| `/agents` | List/select sub-agents |
| `/memory` / `/memory write <text>` | Show or append memory |
| `/goal [set <text>\|clear]` | Show or set the current goal |
| `/distill` | Mine repeated workflows |
| `/diff` | Workspace diff via argv-safe `git` |
| `/clear` | Clear the transcript window |
| `/exit` | Quit |

---

## Verification & Release Gate

```bash
npm run verify
```

The local release gate (single command) chains:

1. UTF-8 validation for `.mjs` / `.js` / `.json` / `.md` under `bin/`,
   `src/`, `scripts/`, `docs/`.
2. Pure-ESM check (no `require(` in `.mjs`).
3. `package.json` metadata (description, license, keywords, `engines.node`,
   branded bins).
4. `.env.example` placeholder enforcement.
5. `node --check` syntax for `bin/tui.mjs` and release scripts.
6. `node --test src/**/*.test.mjs` (full regression suite).
7. `npm audit --audit-level=moderate`.
8. Offline runtime smoke + provider stream smoke + install-from-tarball smoke.
9. `npm pack --dry-run --json` package-content validation.

Run targeted smokes directly:

```bash
npm test                                           # full Node test suite
npm run smoke:runtime                              # offline runtime smoke
npm run smoke:providers                            # offline provider stream smoke
CHOVY_LIVE_PROVIDER_SMOKE=1 npm run smoke:providers  # opt-in live smoke
npm run smoke:providers:matrix                     # provider matrix
node scripts/provider-smoke.mjs --matrix --strict  # release-grade matrix
```

The default smoke path is offline and deterministic. Live and matrix modes
are opt-in because they consume real provider credits.

---

## Repository Layout

```text
.
├── bin/tui.mjs              Single product entry point
├── dist/tui/index.mjs       esbuild bundle of the React/Ink TUI (built artifact)
├── scripts/                 build / verify / smoke / install scripts
├── sdks/vscode/             First-party VS Code adapter
├── src/
│   ├── agents/              Built-in + user sub-agent runtime
│   ├── compact/             Multi-level compaction
│   ├── coordinator/         Orchestrator mode prompt
│   ├── ide/                 Editor bridge (--port)
│   ├── memory/              SQLite + FTS5 memory, team memory, secret guard
│   ├── modes/               Permission & work modes
│   ├── permissions/         Six-layer permission engine
│   ├── proxy/               Protocol translation + provider fail-over
│   ├── query/               QueryEngine + shared stream parser
│   ├── services/            Providers, llmClient, model-router, repl, tool orchestration
│   ├── skills/              Skill registry, conditional activation, lazy loading
│   ├── swarm/               Coordinator + Arbitrator
│   ├── tools/               All built-in tools + getAllTools() registry
│   └── tui/                 React/Ink terminal UI (production path)
├── docs/user/               Public-facing docs
├── assets/mascots/          UI mascots
├── photo/                   TUI screenshots
├── README.md / AGENTS.md / LICENSE
└── package.json / chovy.json / tsconfig.json
```

## Troubleshooting

- **`No API key configured`**: set at least one `*_API_KEY` in `.env`, or
  pass `--model <provider/model>` matching a configured provider.
- **`Chovy TUI requires an interactive TTY.`**: stdin was piped or you are
  inside a non-TTY runner. Use `--print-providers` / `--print-config` for
  headless inspection.
- **`dist/tui/index.mjs missing`**: run `npm run build` once, or remove
  `--no-build`.
- **Windows EBUSY / sqlite locks**: close any other Chovy instance pointing at
  the same `<cwd>/.chovy/memory/`. SQLite uses WAL; `*.db-wal` and `*.db-shm`
  are normal sidecars.
- **Provider keeps returning 5xx**: `CHOVY_PROXY=1` (default) fails over
  before the first token. After-stream errors are not retried automatically;
  lower-tier provider routes are picked by `CHOVY_AUTOROUTE=1`.
- **`rg` / `grep` not found**: Grep falls back to a bounded JS scan. Install
  ripgrep for best speed.
- **Mojibake in TUI**: set the terminal to UTF-8 (`chcp 65001` on Windows).
  All sources are UTF-8 and validated by `npm run verify`.
- **Sub-agent stuck**: cancel from the TUI or send SIGINT; SpawnManager
  propagates abort and cleans up child processes.

---

## Security & Privacy

- `.env` is git-ignored and excluded from `npm pack` by `scripts/verify.mjs`.
  Never commit real keys.
- The team-memory writer (`src/memory/teamMemory.mjs`) runs every payload
  through `secretGuard.mjs` (env-assignment, `sk-`/`AKIA`/`ghp_` prefixes,
  private-key blocks, high-entropy tokens).
- WebFetch / WebSearch reject local/private hosts and follow strict redirect
  target validation.
- `bypassPermissions` and `--dangerously-skip-permissions` skip user prompts
  but **still** enforce structural path safety. Use only on trusted local
  trees.
- Bash, FileWrite, FileEdit, NotebookEdit, formatters, Git, MCP, Hooks,
  ProactiveAgent, SSH, Voice, Daemon, Clipboard - all use argv-only
  execution; no shell string interpolation.

Report vulnerabilities privately via GitHub Security Advisories on this repo.
Do not open public issues for security reports.

---

## Contributing

1. Fork & create a feature branch (`feat/...` or `chore/...`).
2. Match local style: ASCII by default, Chinese comments allowed near
   existing Chinese comments.
3. All new source files are `.mjs` ESM. No `require`. No new TypeScript
   files.
4. Add `*.test.mjs` next to the changed module; run
   `node --test src/path/to/file.test.mjs`.
5. Before opening a PR, run **`npm run verify`** locally - it must pass.
6. Update `AGENTS.md` if you change the architecture surface; update
   `docs/user/` if you change user-visible behavior.

PR template (recommended):

```text
### Summary
### Scope of change
### Tests added/updated
### `npm run verify` result
### Risks & rollback
```

---

## Roadmap

- [ ] Stable v1.0.0 release after the open-source cleanup pass.
- [ ] First-class MCP HTTP/SSE remote transport.
- [ ] Pluggable provider registry + community providers.
- [ ] Standalone VSIX bundle for the VS Code adapter.
- [ ] Optional web UI sharing the engine.

---

## License

[MIT](LICENSE) (c) Chovy Code contributors.

The mascot art under `assets/mascots/` is (c) Chovy Code and licensed for use
only as part of this project's UI.

---

## Acknowledgements

Built on top of (and grateful to): Anthropic SDK, OpenAI SDK, Ink, React,
esbuild, better-sqlite3, glob, commander, zod.
