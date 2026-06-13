# Chovy Code

Chovy Code is a pure JavaScript coding agent inspired by Claude Code. It supports interactive chat, one-shot runs, a terminal UI, multi-provider LLM backends, tool execution, permission modes, sessions, sub-agents, and package-level release checks.

## Requirements

- Node.js 20 or newer.
- At least one provider API key for real model runs.
- On Windows, Chovy resolves Git Bash, `cmd.exe`, or PowerShell for shell tools. Set `CHOVY_SHELL` to force a specific shell.

## Install

```bash
npm install
cp .env.example .env
```

Set one or more API keys in `.env`:

```bash
ANTHROPIC_API_KEY=your-key
MIMO_API_KEY=your-key
DEEPSEEK_API_KEY=your-key
GLM_API_KEY=your-key
KIMI_API_KEY=your-key
MINIMAX_API_KEY=your-key
```

## Commands

```bash
node bin/agent.mjs chat
node bin/agent.mjs run "inspect this project and summarize risks"
node bin/agent.mjs run "fix the bug" --mode build --permission acceptEdits
node bin/agent.mjs tui
node bin/agent.mjs providers
node bin/ppt.mjs "release plan"
```

Installed package bins:

```bash
chovy --help
chovy-agent --help
chovy-tui --help
chovy-ppt --help
```

## Provider Selection

Use `-m` or config `model` values in `provider/model` form:

```bash
node bin/agent.mjs run "hello" -m anthropic/claude-sonnet-4-20250514
node bin/agent.mjs run "hello" -m mimo_anthropic/mimo-v2.5-pro
node bin/agent.mjs run "hello" -m deepseek/deepseek-chat
node bin/agent.mjs run "hello" -m minimax/MiniMax-M2.7
```

Supported built-in providers:

| Provider | Protocol | Key |
|---|---|---|
| `anthropic` | Anthropic | `ANTHROPIC_API_KEY` |
| `mimo_anthropic` | Anthropic-compatible | `MIMO_API_KEY` |
| `mimo` | OpenAI-compatible | `MIMO_API_KEY` |
| `deepseek` | OpenAI-compatible | `DEEPSEEK_API_KEY` |
| `glm` | OpenAI-compatible | `GLM_API_KEY` |
| `kimi` | OpenAI-compatible | `KIMI_API_KEY` |
| `minimax` | OpenAI-compatible | `MINIMAX_API_KEY` |

## Verification

Run the full local release gate before publishing or packaging:

```bash
npm run verify
```

The gate checks syntax, the full test suite, `npm audit --audit-level=moderate`, mocked provider streaming, install-from-tarball command smoke, and package contents.

Run provider smoke checks directly:

```bash
npm run smoke:providers
CHOVY_LIVE_PROVIDER_SMOKE=1 npm run smoke:providers
node scripts/provider-smoke.mjs --live --model mimo_anthropic/mimo-v2.5-pro
npm run smoke:providers:matrix
node scripts/provider-smoke.mjs --matrix --strict
```

The default provider smoke path is offline and deterministic. The live path is opt-in because it uses network access and provider credits. The matrix path checks the release-supported providers, skips missing keys by default, and fails if no configured provider can be tested; add `--strict` before a market release to fail on every missing provider key.

## Architecture

- `bin/agent.mjs`: main CLI for chat, run, TUI forwarding, providers, sessions, and conversations.
- `bin/tui.mjs`: full-screen terminal UI entrypoint.
- `src/query/QueryEngine.mjs`: main runtime loop used by REPL/TUI/run.
- `src/query/query.mjs`: shared provider stream parser.
- `src/services/providers.mjs`: Anthropic and OpenAI-compatible provider adapters.
- `src/services/tool-orchestration.mjs`: read-only tool parallelism and write-tool serialization.
- `src/permissions/`: permission evaluation, path safety, and mode behavior.
- `src/tools/`: built-in tools such as Bash, FileRead, FileWrite, FileEdit, Glob, Grep, Agent, and Compose.
- `src/agents/`: built-in and custom sub-agent loading/runtime.
- `src/session/`: persisted session bridge and stores.
- `src/mcp/`: local stdio MCP runtime support. Remote MCP config is parsed for compatibility, but HTTP/SSE transports fail explicitly until a real remote transport is implemented.

## Safety Notes

- `.env` is gitignored and must not be published.
- `acceptEdits` allows approved edit flows but still enforces path safety checks.
- `bypass` and `--dangerously-skip-permissions` are intended only for trusted local workflows.
- `BashTool` is destructive by default and is serialized with write tools.

## Product Hardening

See `docs/product-hardening-audit.md` for the current audit against the reference projects, implemented hardening work, verification evidence, and remaining maturity plan.
