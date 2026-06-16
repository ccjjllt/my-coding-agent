# AGENTS.md

## Project Overview

A from-scratch Chovy Code agent. Pure JavaScript (ESM `.mjs`), no TypeScript compilation. The `tsconfig.json` exists only for editor type-checking via JSDoc annotations.

## Quick Start

```bash
npm install
cp .env.example .env   # then set at least one API key
node bin/tui.mjs                 # full-screen Chovy TUI
node bin/tui.mjs --model minimax/MiniMax-M2.7
```

## Commands

| What | Command |
|------|---------|
| Chovy TUI | `node bin/tui.mjs` |
| Chovy TUI with model | `node bin/tui.mjs -m minimax/MiniMax-M2.7` |
| Chovy TUI with project | `node bin/tui.mjs D:/work/project` |
| Full test suite | `npm test` |
| Release verification | `npm run verify` |

## Architecture

### Entry Points

- `bin/tui.mjs` - The only product entry point; all user workflows start in the Chovy terminal UI

### Core Loop

`QueryEngine` (`src/query/QueryEngine.mjs`) is the primary engine used by the TUI. It:
1. Builds a 5-layer system prompt (override -> coordinator -> agent -> custom -> default)
2. Calls the LLM via `streamWithProvider()`
3. Executes tool calls via `runTools()` (read-only tools run concurrently, write tools serial)
4. Auto-compacts context when token usage exceeds thresholds

`AgentLoop` (`src/services/agent-loop.mjs`) is a compatibility loop used by `runAgent()` for sub-agents and shares the same query/provider parsing path to avoid protocol drift.

### Multi-Provider System

Defined in `src/services/providers.mjs`. Providers:
- **anthropic**: Claude models (Anthropic protocol)
- **mimo_anthropic**: MiMo via Anthropic-compatible endpoint
- **deepseek, glm, kimi, minimax**: OpenAI-compatible protocol
- **mimo**: MiMo via OpenAI-compatible endpoint

`resolveProvider()` accepts provider name, model name, or keyword and auto-detects from env vars. Bare MiMo model names route to the validated Anthropic-compatible MiMo endpoint; explicit `mimo/...` keeps OpenAI-compatible MiMo access.

### Tool System

All tools use `buildTool()` factory from `src/types/index.mjs`. Each tool defines:
- `isReadOnly()` - determines if it can run concurrently
- `isDestructive()` - for permission checks
- `checkPermission()` - tool-level permission gate

Key tools: `Bash`, `FileRead`, `FileWrite`, `FileEdit`, `Glob`, `Grep`, `Agent` (sub-agent launcher), `WebFetch`, `WebSearch`, `LSP`, `NotebookEdit`, `TodoWrite`, `AskUserQuestion`.

Tool registry: `src/tools/index.mjs` -> `getAllTools()`.

### Permission System

Six-layer security check in `src/permissions/permissions.mjs`:
1. Tool-level rules (deny/ask/checkPermissions)
2. Permission mode filter (`bypassPermissions` -> allow unless a structural safety check rejects)
3. Mode conversion (`dontAsk` + ask -> deny)
4. Auto mode classifier (whitelist + readonly + circuit breaker)
5. User interaction
6. Final decision rendering

Canonical modes: `default`, `bypassPermissions`, `dontAsk`, `auto`, `acceptEdits`, `plan`. Legacy aliases such as `bypass`, `bypass-permissions`, `accept`, and `dont-ask` are normalized in `src/permissions/PermissionMode.mjs`.

### Sub-Agent System

`src/agents/` provides built-in agent types: `general-purpose`, `Explore`, `Plan`, `verification`, `chovy-code-guide`. Agents are launched via `AgentTool` and can run sync or background.

### Feature Flags

`src/tools/index.mjs` has a `FEATURE_FLAGS` object. All currently `false`. Use `feature()` / `setFeature()` to check/set.

## Conventions

- **All source files are `.mjs`** - never use `.js` or `.ts` for new source files.
- **ESM only** - use `import`/`export`, not `require`.
- **Chinese comments** are common throughout the codebase; follow this style when adding explanatory comments near existing Chinese comments.
- **Tests use Node's built-in test runner** - add focused `*.test.mjs` coverage for behavioral changes.
- **No linter/formatter configured** - follow existing local style.
- **`.env` is gitignored** - never commit API keys. `.env.example` must contain placeholders only.
- Tools are registered in `src/tools/index.mjs` via `getAllTools()`.
- Permission logic lives in `src/permissions/`, re-exported through `src/services/permission.mjs`.

## Quality Gates

- Run targeted tests while iterating, for example `node --test src/path/to/file.test.mjs`.
- Run `npm test` before broad changes are considered stable.
- Run `npm run verify` before release claims. It checks UTF-8 validity, ESM constraints, syntax, `.env.example` secrets, package metadata, the full test suite, `npm audit`, offline provider smoke, install smoke, and package dry-run contents.

## Gotchas

- Live provider validation requires real API keys. Offline smoke is covered by `npm run verify`; strict live matrix validation is separate.
- `docs/external-audits/` is internal/reference-only and must not ship in npm packages.
- The `src/harness/`, `src/hooks/`, and `src/skills/` directories include some compatibility or work-in-progress surfaces; keep shared behavior routed through production implementations when possible.
- `src/agents/builtInAgents.mjs` (camelCase) is the runtime registry used by SpawnManager / Coordinator / ComposeTool / runAgent / loadAgentsDir / `agents/index.mjs`. The kebab-case `src/agents/builtin-agents.mjs` is a historical parallel module that only feeds `src/agents/agent-index.mjs` and tests; do not import it from production code, and never let the two filenames collide on case-insensitive disks.

## Multi-Agent Collaboration

`src/swarm/Coordinator.mjs` dispatches up to 100 worker tasks (read-only in parallel, writes serial). `src/swarm/Arbitrator.mjs` aggregates worker outputs via a judge model into a standardized result (`{decision, confidence, synthesis, contributions, dissent}`). `src/services/model-router.mjs` routes workers to cost-appropriate models by tier (`cheap-explore` / `standard` / `strong-reason` / `verify`). The `Coordinator` tool exposes `arbitrate` and `autoRoute` flags.

Coordinator orchestration mode (`src/coordinator/coordinatorMode.mjs`) provides a phased workflow prompt (Research→Synthesize→Implement→Verify) for pure-orchestrator agents; enable with `CHOVY_COORDINATOR_MODE=1`. `src/agents/forkedSideOp.mjs` runs cache-efficient background LLM ops that reuse the parent engine's provider config. `src/agents/permissionMailbox.mjs` lets worker agents delegate permission decisions to the leader via an eventBus request/response channel.

## Protocol Proxy & Provider Failover

`src/proxy/` is the protocol-translation + failover layer (default ON, `CHOVY_PROXY=0` disables). `query.mjs` routes through `proxyStream.mjs`, which: (1) builds a failover chain (same-protocol providers first), (2) delegates to `streamWithProvider` for protocol dispatch, (3) on a transient error (5xx/429/network) before the first streamed token, marks the provider as cooled-down and fails over to the next. Failed providers cool down (30s base, exponential backoff up to 5min) via `ProviderHealthRegistry`. `transforms.mjs` holds the bidirectional Anthropic⇄OpenAI message/tool/stop-reason converters.

## Memory & Context

Cross-session memory is SQLite-backed (`src/memory/MemoryStore.mjs`, FTS5). `recallMemories` defaults to LLM-based selection (`CHOVY_RECALL_LLM=0` to disable) and tags recalled items with their source (P1.7: `MemoryHeader.source` parsed from frontmatter). `src/compact/hierarchicalCompact.mjs` precipitates accumulated compact summaries into `MEMORY.md` once they exceed a threshold, enabling near-infinite single-session context.

Multi-level compaction (P2.3): `partialCompact` truncates oversized tool_results by size; `microCompact` summarizes old tool_results by tool type (Read/Bash/Grep high-output tools → one-line summary); `snipCompact` snips the middle of very long (≥80-turn) sessions. All three run in the tool-batch loop; `autoCompact` is the heavy low-frequency summarizer; `hierarchicalCompact` precipitates cross-session.

Team memory (`src/memory/teamMemory.mjs`) stores cross-member shared memories under `<cwd>/.chovy/memory/team/`; writes are guarded by `secretGuard.mjs` (multi-layer secret detection: env-assignment, credential prefixes sk-/AKIA/ghp_, private keys, high-entropy tokens) to prevent credential leakage.

## Skill System

`src/skills/SkillRegistry.mjs` loads bundled + project skills. P2.5 adds: conditional activation (`paths:` frontmatter, gitignore-style glob matching via `skillActivation.mjs` — a skill activates only when an operated file matches); dynamic discovery (`discoverNestedSkills` walks up from file paths to find nested `.chovy/skills/`, filtering `node_modules`/`.git`); and searchHint lazy loading (`lazy:` skills inject only name+description by default, loading the body only when the query matches).

## Self-Evolution

`autoDream` (every 8 turns) and `autoDistill` (every 16 turns) are enabled by default (`CHOVY_AUTO_DREAM=0` / `CHOVY_AUTO_DISTILL=0` to disable). They consolidate sessions into `MEMORY.md` and `SKILL.md` files; the next turn re-loads them via the memory context bridge.

