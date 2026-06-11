# AGENTS.md

## Project Overview

A from-scratch coding agent inspired by Claude Code. Pure JavaScript (ESM `.mjs`), no TypeScript compilation — the `tsconfig.json` exists only for editor type-checking via JSDoc annotations.

## Quick Start

```bash
npm install
cp .env.example .env   # then set at least one API key
node bin/agent.mjs chat          # interactive REPL
node bin/agent.mjs run "prompt"  # single-shot execution
node bin/ppt.mjs "topic"         # generate a PPT (requires pptxgenjs)
```

## Commands

| What | Command |
|------|---------|
| Interactive chat | `node bin/agent.mjs chat` |
| Single execution | `node bin/agent.mjs run "prompt"` |
| List providers | `node bin/agent.mjs providers` |
| Manage conversations | `node bin/agent.mjs conversations -l` |

## Architecture

### Entry Points

- `bin/agent.mjs` — Main CLI (chat, run, providers, conversations)
- `bin/ppt.mjs` — Standalone PPT generator (uses pptxgenjs, not part of agent system)

### Core Loop

`QueryEngine` (`src/query/QueryEngine.mjs`) is the primary engine used by the REPL. It:
1. Builds a 5-layer system prompt (override → coordinator → agent → custom → default)
2. Calls the LLM via `streamWithProvider()`
3. Executes tool calls via `runTools()` (read-only tools run concurrently, write tools serial)
4. Auto-compacts context when token usage exceeds thresholds

`AgentLoop` (`src/services/agent-loop.mjs`) is an older/simpler loop used by `runAgent()` for sub-agents.

### Multi-Provider System

Defined in `src/services/providers.mjs`. Providers:
- **anthropic**: Claude models (Anthropic protocol)
- **mimo_anthropic**: MiMo via Anthropic-compatible endpoint
- **deepseek, glm, kimi, minimax**: OpenAI-compatible protocol
- **mimo**: MiMo via OpenAI-compatible endpoint

`resolveProvider()` accepts provider name, model name, or keyword — auto-detects from env vars.

### Tool System

All tools use `buildTool()` factory from `src/types/index.mjs`. Each tool defines:
- `isReadOnly()` — determines if it can run concurrently
- `isDestructive()` — for permission checks
- `checkPermission()` — tool-level permission gate

Key tools: `Bash`, `FileRead`, `FileWrite`, `FileEdit`, `Glob`, `Grep`, `Agent` (sub-agent launcher), `WebFetch`, `WebSearch`, `LSP`, `NotebookEdit`, `TodoWrite`, `AskUserQuestion`.

Tool registry: `src/tools/index.mjs` → `getAllTools()`.

### Permission System

Six-layer security check in `src/permissions/permissions.mjs`:
1. Tool-level rules (deny/ask/checkPermissions)
2. Permission mode filter (bypass → allow all)
3. Mode conversion (dontAsk + ask → deny)
4. Auto mode classifier (whitelist + readonly + circuit breaker)
5-6. User interaction

Modes: `default`, `bypassPermissions`, `bypass`, `dontAsk`, `auto`, `acceptEdits`, `plan`.

### Sub-Agent System

`src/agents/` provides built-in agent types: `general-purpose`, `Explore`, `Plan`, `verification`, `claude-code-guide`. Agents are launched via `AgentTool` and can run sync or background.

### Feature Flags

`src/tools/index.mjs` has a `FEATURE_FLAGS` object. All currently `false`. Use `feature()` / `setFeature()` to check/set.

## Conventions

- **All source files are `.mjs`** — never use `.js` or `.ts` for new files
- **ESM only** — use `import`/`export`, not `require`
- **Chinese comments** throughout the codebase — follow this style
- **No test framework configured** — there are no tests yet
- **No linter/formatter configured** — follow existing code style
- **`.env` is gitignored** — never commit API keys
- Tools are registered in `src/tools/index.mjs` via `getAllTools()`
- Permission logic lives in `src/permissions/`, re-exported through `src/services/permission.mjs`

## Gotchas

- The `works/` directory contains Chinese-language feature spec files (not code)
- `.env.example` contains a real MiMo API key — do not rotate it
- `BashTool` spawns `bash` — will fail on Windows without WSL/Git Bash
- `ppt.mjs` requires `pptxgenjs` which is not in `package.json` dependencies
- The `src/harness/`, `src/hooks/`, `src/skills/`, `src/coordinator/` directories exist but appear to be stubs or work-in-progress
