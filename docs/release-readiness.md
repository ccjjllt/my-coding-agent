# Release Readiness

This checklist is the minimum gate before distributing Chovy Code as a package or handing it to users.

## Required Gate

```bash
npm run verify
```

This command must pass locally. It covers:

- TUI syntax checks for `bin/tui.mjs` and release scripts.
- UTF-8 validation for `.mjs`, `.js`, `.json`, and `.md` files under `bin/`, `src/`, `scripts/`, and `docs/`.
- `.env.example` validation that rejects non-placeholder provider API keys.
- Package publication metadata validation, including non-empty `description`, `license`, and `keywords`, an explicit `engines.node` range, branded bin names, and required release files.
- Pure ESM validation that rejects CommonJS `require` calls inside `.mjs` files under `bin/`, `src/`, and `scripts/`.
- Full `node --test` regression suite.
- `npm audit --audit-level=moderate`.
- Offline core runtime smoke covering high fan-out read-only tools, tool timeout/abort, pre-output provider failover, partial-output no-failover behavior, and conservative in-process backend permission defaults.
- Long-session QueryEngine soak covering tool use, micro/snip compaction, checkpointing, and final-answer retention.
- Offline provider stream smoke.
- Install-from-tarball smoke for `chovy`, `chovycode`, and `cc` bins.
- `npm pack --dry-run --json` package-content validation.
- Runtime event contract regressions for engine events and tool orchestration events.
- Provider retry regressions for controlled pre-output stream creation retry, 401 no-retry behavior, `Retry-After` handling, cancellable retry waits, and OpenAI-compatible request signal propagation.
- REPL/TUI runtime status regressions for cancellation, context blocking, compaction failure, and max-turn terminal states.
- Large transcript compaction, tool-result truncation, and budgeted context rebuild regressions.
- Sub-agent cancellation propagation regressions for coordinator dispatch and worker runtime aborts.
- TUI precedence regressions proving explicit `--model` and `--mode` override config defaults.
- SpawnManager background cancellation and safe cleanup regressions.
- Dream/Distill regressions proving non-empty consolidation/distillation inputs require a configured LLM and valid JSON, while genuinely empty inputs remain successful no-ops.
- Generated asset durability regressions for atomic `MEMORY.md`, `SKILL.md`, and `TODO.md` writes.
- Persistent state-file durability regressions for atomic credentials, conversations, command history, JSON storage, TUI config, and default rules writes.
- SQLite-backed large memory soak, category-aware memory retention, and project-contained legacy markdown mirrors.
- Atomic checkpoint, notes, task progress, and memory markdown write regressions.
- Checkpoint pressure and size regressions for token-pressure auto-checkpointing, forced/pre-compaction checkpoint triggers, 64KB bounded checkpoint markdown, critical-field preservation, and UTF-8-safe truncation.
- Permission path-boundary regressions for default external FileRead confirmation, explicit external-read allow rules, and symlink escape handling.
- FileRead resource-boundary regressions for streaming bounded reads, product limit clamping, binary-file rejection, cancelled parent signals, scan-budget truncation, and long-line output shortening.
- Grep/Glob search-boundary regressions for shell-looking grep patterns, workspace-contained search roots, result limits, and truncation metadata.
- Grep fallback regressions for missing or blocked external search binaries, preserving bounded JavaScript search in restricted Windows/sandbox environments.
- FileEdit/FileWrite internal safety regressions for atomic writes, dangerous target rejection, binary edit rejection, and write/edit size limits.
- NotebookEdit internal safety regressions for atomic writes, dangerous target rejection, `.ipynb` extension enforcement, and notebook/source size limits.
- REPL/TUI `/diff` command-boundary regressions for argv-based git invocation, shell-looking pathspecs, workspace-contained paths, and output limits.
- Git API command-boundary regressions for argv-based git invocation, shell-looking commit arguments, and non-string argv rejection.
- Synchronous startup git-metadata regressions for argv-based system prompt and environment checks.
- Formatter command-boundary regressions for argv-based formatter execution and unsafe Windows shell fallback rejection.
- Synchronous executable-detection regressions for argv-safe formatter/LSP availability checks, argv-safe Git executable discovery, and argv-safe swarm tmux detection.
- CommandTemplate shell-injection regressions for read-only output injection, default blocking of unknown/write-like commands, unsafe compound command blocking, and command count/length limits.
- Generic Shell execution-boundary regressions for safe executable lookup, argv-based synchronous shell startup, output truncation, and process tracking cleanup.
- MCP local process regressions for command/env config validation, request and stdout buffer limits, pending-request cleanup, explicit remote-transport rejection, and MiMo compatibility config normalization.
- Hook executor resource-boundary regressions for command/HTTP input limits, command output limits, HTTP response limits, truncation metadata, and header interpolation tolerance.
- ProactiveAgent background-task regressions for resolved-shell execution, child-process cancellation, timeout handling, output limits, and invalid command rejection.
- TUI shell command regressions for argv-based resolved-shell execution, output limits, timeout handling, interrupt handling, invalid command rejection, and visible truncation formatting.
- SSH command-boundary regressions for argv-based `ssh`/`scp` invocation, host/user/port/command/path validation, structured connection failure, timeout, and output limits.
- VoiceInput process-boundary regressions for argv-based `whisper` invocation, audio/language validation, timeout handling, output limits, and JSON/fallback transcript parsing.
- Daemon process-boundary regressions for argv-based detached spawn, command/argv/pid validation, safe log stream handling, process status, and pid cleanup.
- Clipboard regressions for platform-specific argv candidates, fallback behavior, and shell-free copy execution shared by REPL and TUI.
- REPL startup syntax checks covering legacy mojibake display strings that previously broke ESM parsing.
- WebFetch/WebSearch network-boundary regressions for HTTP(S)-only URL validation, local/private host and DNS rejection, redirect target validation, response byte limits, query/result limits, unsafe result URL filtering, and abort handling.
- LSPTool command-boundary regressions for argv-based diagnostics, workspace-contained file paths, shell-looking filenames, syntax error reporting, compatibility-entry delegation, and abort handling.
- Bash command-safety regressions for compound commands, command/process substitution, output redirection, unsafe environment assignments, destructive subcommands, read-only command prefix-boundary matching, and explicit allow/ask/deny precedence.
- BashTool output/startup/classification regressions for command-boundary read-only detection, output byte limits, invalid shell startup errors, foreground timeout behavior, abort handling, and shell/exit metadata.
- Full-screen TUI failure-rendering regressions proving abort/error turns are visibly rendered as failure state in the layout, not only tracked as runtime terminal events.
- TUI entrypoint smoke coverage proving help exits cleanly without starting the full-screen app.

## Optional Live Provider Gate

Run this before a market release when API keys and network access are available:

```bash
CHOVY_LIVE_PROVIDER_SMOKE=1 npm run smoke:providers
node scripts/provider-smoke.mjs --live --model anthropic/claude-sonnet-4-20250514
node scripts/provider-smoke.mjs --live --model mimo_anthropic/mimo-v2.5-pro
node scripts/provider-smoke.mjs --live --model minimax/MiniMax-M2.7
node scripts/provider-smoke.mjs --live --model deepseek/deepseek-chat
npm run smoke:providers:matrix
node scripts/provider-smoke.mjs --matrix --strict
```

The live smoke sends a tiny prompt and expects a minimal `OK` response. Keep it opt-in because it consumes provider credits and depends on external service availability.
It retries three times by default to absorb transient empty streams or provider edge blips; use `--attempts N` to tune that gate without accepting empty completions as success. For a final release sign-off, prefer `--attempts 5` when provider rate limits allow it.
The matrix mode validates the release-supported provider set: Anthropic, MiMo Anthropic-compatible, DeepSeek, GLM, Kimi, and MiniMax. Missing keys are skipped by default, but the matrix still fails when nothing is configured; `--strict` or `--require-all` turns every missing key into a release-blocking failure. The OpenAI-compatible MiMo endpoint is intentionally excluded from the default matrix until it passes consistently; add `--include-openai-mimo` only when validating that experimental path.
Prefer `mimo_anthropic/mimo-v2.5-pro` for the MiMo release smoke; the OpenAI-compatible `mimo/mimo-v2.5-pro` endpoint has produced empty completion streams in local live checks and should not be treated as validated until it passes consistently.

## Package Inspection

`npm run verify` already rejects forbidden package paths. For a manual inspection:

```bash
npm pack --dry-run --json
```

The package must include `README.md`, `AGENTS.md`, `LICENSE`, `package.json`, and `bin/tui.mjs`, alongside the whitelisted `assets/`, `bin/`, `scripts/`, `src/`, top-level `docs/*.md`, and `docs/compose/` markdown trees. It must not include `.env`, `.git`, `node_modules`, `package-lock.json`, internal `docs/external-audits/` artifacts, `src/**/*.test.mjs`, or `src/**/__tests__/` test trees.

`package.json` must declare product metadata, the supported Node.js engine range, the product license, and keep `prepublishOnly` wired to `node scripts/verify.mjs`, so accidental npm publication runs the same release gate as local validation.

## Runtime Configuration

Use `.env` or config provider options for keys. Command-line flags have highest priority: explicit `--model` and `--mode` must override project config and environment defaults. Recommended model values use `provider/model` form.

For MiniMax 2.7, set `MINIMAX_API_KEY` in `.env` and use the official model id `minimax/MiniMax-M2.7`:

```json
{
  "model": "minimax/MiniMax-M2.7"
}
```

Run it explicitly with:

```bash
node bin/tui.mjs -m minimax/MiniMax-M2.7
node scripts/provider-smoke.mjs --live --model minimax/MiniMax-M2.7 --attempts 5
```

MiMo Anthropic-compatible remains available when that provider is the intended release target:

```json
{
  "model": "mimo_anthropic/mimo-v2.5-pro",
  "permissionMode": "default",
  "provider": {
    "mimo_anthropic": {
      "options": {
        "baseURL": "https://token-plan-cn.xiaomimimo.com/anthropic"
      }
    }
  }
}
```

## Windows Shells

`BashTool` resolves a usable shell in this order: `CHOVY_SHELL`, `SHELL`, Git Bash candidates, `ComSpec`, then PowerShell. Set `CHOVY_SHELL` when a product environment needs deterministic command behavior.

## Runtime Event Contract

TUI and internal Chovy runtime consumers should treat `docs/event-contract.md` and `src/query/event-contract.mjs` as the public event contract. Event compatibility is additive: consumers must ignore unknown events and fields, while removing or renaming stable fields requires a version bump.

## Known Remaining Maturity Work

- Rerun the requested 10 external model audits after a valid DeepSeek key is available, or with an explicitly approved available provider.
- Run the live provider matrix in strict mode for every provider intended for release support. Current live evidence covers `minimax/MiniMax-M2.7`; MiMo Anthropic-compatible must be rerun after quota is restored, and strict full-matrix release sign-off still needs valid `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `GLM_API_KEY`, and `KIMI_API_KEY`.
