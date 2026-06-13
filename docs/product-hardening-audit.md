# Chovy Code Product Hardening Audit

This document records the current product-hardening audit against `D:/Desktop/MiMo-Code-main` and `D:/Desktop/cc-haha-main`. It separates changes already landed from deeper work that should be scheduled before claiming market-ready maturity.

## Reference Patterns Reviewed

- MiMo-Code emphasizes provider-aware runtime config, generated SDK contracts, model group resolution, explicit config migrations, checkpoint budgets, plugin hooks, and typed event surfaces.
- cc-haha emphasizes quality gates, permission queues, linked abort controllers, provider-aware teammate spawning, permission propagation, sandbox/mailbox coordination, and operational smoke checks.
- Chovy should keep its simpler pure ESM architecture, but the reliability bar should match those systems: one protocol parser, cancellable work, reproducible verification, and documented contracts.

## High-Risk Findings

1. OpenAI-compatible tool streaming was split across provider, `query()`, and legacy `AgentLoop`, with multi-tool calls vulnerable to argument mixing or dropped calls.
2. Tool cancellation was incomplete: `QueryEngine.abort()` was a stub and tool orchestration could continue after a cancellation signal.
3. `BashTool` assumed `bash` exists, which breaks Windows setups without Git Bash or WSL despite Windows being a likely development environment.
4. There was no single quality-gate command combining syntax checks, tests, and package validation.
5. Legacy surfaces (`src/services/agent-loop.mjs`, `src/tools/core/index.mjs`) could diverge from the main implementation if not retired or covered.
6. The project still lacks live provider smoke tests, deep security regression scenarios, and release documentation.
7. Permission path checks had two product-grade edge cases: same-prefix sibling directories could be mistaken for workspace paths, and symlink resolution did not reliably detect writes escaping the workspace.

## Changes Implemented In This Pass

1. Unified OpenAI-compatible tool-call handling in `src/services/providers.mjs`:
   - Prior assistant tool calls are now replayed as OpenAI `tool_calls`.
   - Streaming tool calls are tracked by tool-call index/id, supporting multiple concurrent tool calls.
   - Empty tool lists no longer send an unnecessary `tools` field.

2. Hardened `src/query/query.mjs`:
   - Accepts `AbortSignal` and forwards it to providers.
   - Aggregates tool JSON deltas by call id, preventing argument mixing.
   - Returns a structured aborted result.

3. Hardened `src/query/QueryEngine.mjs`:
   - Uses one per-turn `AbortController` for provider calls and tool execution.
   - Implements `abort()` and clears controller state reliably.
   - Stops immediately when tools or provider streams report cancellation.

4. Hardened `src/services/tool-orchestration.mjs`:
   - Stops before starting work if the signal is already aborted.
   - Stops serial batches before the next tool after an abort.
   - Emits explicit aborted events for the caller.

5. Hardened `src/tools/BashTool.mjs`:
   - Resolves a shell across Unix, Git Bash on Windows, `ComSpec`, and PowerShell fallback.
   - Supports `CHOVY_SHELL`/`SHELL` override.
   - Handles background, timeout, startup error, and abort with single-settlement behavior.
   - Adds execution metadata including shell and exit status.

6. Unified legacy `src/services/agent-loop.mjs` with the shared `query()` parser to avoid protocol drift.

7. Unified legacy `src/tools/core/index.mjs` as a compatibility wrapper around the production tool modules:
   - Core tool tests and runtime tool exports now use the same implementations.
   - Read-only search/read tools are explicitly marked concurrency-safe.

8. Added `npm run verify` via `scripts/verify.mjs`:
   - Validates `.mjs`, `.js`, `.json`, and `.md` files under `bin/`, `src/`, `scripts/`, and `docs/` are valid UTF-8 before syntax/test execution.
   - Validates `.env.example` does not contain real provider API keys.
   - Validates package publication metadata, including a non-empty `license` field, required branded bin names, and required package files.
   - Rejects CommonJS `require` calls inside `.mjs` modules under `bin/`, `src/`, and `scripts`, preserving the project's pure ESM runtime contract.
   - Checks `bin/agent.mjs`, `bin/tui.mjs`, and `bin/ppt.mjs` syntax.
   - Checks release smoke scripts syntax.
   - Runs the full `npm test` suite.
   - Runs `npm audit --audit-level=moderate` so vulnerable direct/transitive dependencies block release validation.
   - Runs an offline provider-stream smoke check.
   - Installs the packed tarball into a temporary app and verifies the installed command bins are runnable.
   - Runs `npm pack --dry-run --json`, rejects forbidden package paths such as `.env`, `.env.example`, `.git`, `docs/external-audits/`, `node_modules`, and `package-lock.json`, and verifies required package files are present.

9. Added a `package.json` package `files` whitelist so release tarballs include product code/assets/docs but exclude local environment, internal audit, and dependency artifacts.

10. Hardened permission path boundaries:
   - `external_directory` checks now use normalized path containment instead of raw string prefix matching.
   - `external_directory` checks now resolve symlinks before deciding whether a path is inside the workspace, while still allowing config rules to match the original or real target path.
   - File edit safety checks resolve real paths through symlinks, including existing parent directories for not-yet-created targets.
   - `FileRead` now requires confirmation before reading paths outside the workspace by default, including workspace symlinks that resolve outside the workspace; explicit `external_directory` allow rules remain available for intentional external reads.
   - Added regressions for same-prefix sibling paths, default external `FileRead` confirmation, explicit external-read allow rules, FileRead symlink escape, and symlink-based workspace escape in `acceptEdits` mode.

11. Added regression tests:
   - `src/query/query.test.mjs`
   - `src/services/agent-loop.test.mjs`
   - `src/services/tool-orchestration.test.mjs`
   - `src/tools/BashTool.test.mjs`
   - Expanded `src/permissions/permissions.test.mjs`
   - Expanded `src/services/providers.test.mjs`

12. Fixed release/install readiness gaps:
   - Added `pptxgenjs` as a runtime dependency because `bin/ppt.mjs` imports it directly.
   - Added package bins for `chovy`, `chovy-agent`, `chovy-tui`, and `chovy-ppt`.
   - Added `scripts/install-smoke.mjs` to validate package installation from the generated tarball.

13. Remediated dependency security audit:
   - Upgraded `@anthropic-ai/sdk` to `^0.104.1`, resolving the moderate advisories reported for the older SDK line.
   - Anthropic stream calls now pass the request `AbortSignal` directly through SDK request options.

14. Added release-facing provider validation and docs:
   - `scripts/provider-smoke.mjs` verifies the provider streaming path offline by default.
   - The same script supports opt-in live smoke checks via `--live` or `CHOVY_LIVE_PROVIDER_SMOKE=1`.
   - Live smoke retries three times by default and reports event-count diagnostics, so transient empty streams are retried without being accepted as success.
   - Live smoke now uses a 128-token response budget and falls back to final `message_complete` text blocks when a compatible provider does not emit text deltas, matching the runtime query parser's compatibility behavior.
   - Matrix mode validates the release-supported provider set and has a strict mode for market-release gates that must fail on missing provider keys.
   - `README.md` now documents install, commands, provider selection, release verification, live smoke, safety notes, and architecture.
   - `docs/release-readiness.md` records the release gate, live provider gate, package inspection, runtime config, and remaining maturity work.

15. Hardened permission rule precedence:
   - Explicit Bash deny/ask rules now run before read-only command auto-allow.
   - Shell rule matching now honors the target tool name and supports both structured permission rules and simple rule objects.
   - Tool-level safety rejections continue to override config allow and `bypassPermissions` mode.
   - Added regressions for Bash deny/ask precedence and tool safety override behavior.

16. Added a public runtime event contract:
   - `src/query/event-contract.mjs` defines stable engine, tool orchestration, and CLI JSONL event names and required fields.
   - `src/query/event-contract.test.mjs` validates representative events and scans runtime sources so new events must be added deliberately.
   - `docs/event-contract.md` documents consumer compatibility rules, JSONL envelopes, terminal events, and integration guidance.

17. Added large-context and compaction stress regressions:
   - `src/compact/compactEngine.test.mjs` validates large transcript compaction, recent-turn preservation, and oversized tool-result truncation.
   - `src/context/__tests__/ContextRebuilder.test.mjs` now covers tight-budget rebuilds with large checkpoint, project memory, notes, and global memory inputs.
   - These tests protect product behavior when long sessions approach context pressure.

18. Propagated cancellation through sub-agent orchestration:
   - `CoordinatorTool` now passes the active tool `AbortSignal` to `Coordinator`.
   - `Coordinator` short-circuits already-cancelled dispatches, passes signals to workers, records `cancelled` status, and emits `coordinator:worker:cancelled`.
   - `runAgent()` accepts a parent `AbortSignal`, aborts its internal `QueryEngine`, and yields an `aborted` event instead of continuing into provider/tool work.
   - Regression tests cover already-cancelled parent signals, worker `aborted` events, persisted cancelled actor state, and coordinator cancellation events.

19. Hardened CLI option precedence:
   - `bin/agent.mjs` now merges parent command options with subcommand options so explicit `chovy run --model ... --mode ...` values override config and environment defaults.
   - Added regression coverage proving explicit `--model deepseek/...` does not silently fall back to configured MiMo when DeepSeek credentials are missing.
   - Added regression coverage proving explicit `--mode plan` is reflected in JSONL `run_start` metadata.

20. Hardened `SpawnManager` background lifecycle:
   - Each spawned actor now gets an `AbortController`; `cancel()` aborts long-running worker streams instead of only changing registry state.
   - Background tasks are tracked, status updates are made safe against manager shutdown, and `waitForIdle()` lets callers/tests wait for background actor cleanup.
   - Tests inject deterministic fake workers so actor lifecycle tests do not accidentally call live providers when API keys exist locally.

21. Hardened persisted memory behavior under long-session pressure:
   - `MemoryManager` now creates its SQLite base directory during construction, so direct/plugin usage no longer depends on setup having pre-created `.claude/memory`.
   - Legacy project markdown mirrors are now written under the target project path instead of accidentally relative to the current process directory.
   - `loadContext()` now sorts by access count, high-value category priority, and recency so durable decisions/preferences are less likely to be pushed out by large volumes of ordinary notes.
   - Added a SQLite-backed soak regression that writes and reloads a large memory set across manager instances while preserving critical project/global context under the fixed budget.

22. Hardened CLI JSONL failure behavior:
   - `chovy run --format json` now emits a stable `{ "type": "error", "error": "..." }` event for preflight failures such as missing attached files.
   - Added regression coverage so machine consumers are not handed colored/plain text on early run failures.

23. Hardened durable markdown writes:
   - Added `src/memory/atomicWrite.mjs` and routed checkpoint, notes, task progress, and memory markdown writes through atomic temp-file + rename replacement.
   - `atomicWriteFile()` now fsyncs the temporary file before rename and best-effort fsyncs the containing directory after rename, improving crash durability on filesystems that support directory sync.
   - This reduces the chance of corrupted checkpoint/memory files if the process exits during a write.
   - Added regressions proving repeated checkpoint overwrites replace old content cleanly, notes/task progress remain complete across updates, and temporary files are not left behind on successful writes.

24. Hardened Bash command classification around read-only auto-allow:
   - Compound commands and output redirection are now checked before read-only command auto-allow, so commands such as `ls && touch pwned` and `echo hi > pwned` require confirmation instead of being silently allowed.
   - Dangerous subcommands inside otherwise read-only-looking chains continue to be denied, while read-only pipelines such as `ls | rg foo` remain allowed.
   - Read-only command and built-in prefix checks now require a real command boundary, so unknown commands such as `lsfoo`, `catastrophe README.md`, `git statusx`, and `rgfoo pattern` are no longer auto-allowed just because they share a prefix with a safe command.
   - Command substitution and single-ampersand command chains are now checked before read-only auto-allow, so `echo $(touch pwned)`, backtick substitution, and `ls & touch pwned` require confirmation instead of being silently allowed.
   - Bash process substitution is now confirmation-gated before read-only auto-allow, so commands such as `cat <(touch pwned)` and `diff <(ls) >(touch pwned)` cannot hide executable subcommands inside a read-only-looking wrapper.
   - Append redirection and `tee` writes remain confirmation-gated.
   - Added `src/permissions/bashPermissions.test.mjs` to lock these safety boundaries.

25. Routed default MiMo selection to the validated Anthropic-compatible endpoint:
   - Bare MiMo model names such as `mimo-v2.5-pro` and automatic `MIMO_API_KEY` provider discovery now resolve to `mimo_anthropic`, the endpoint that passed live smoke.
   - Explicit `mimo/...` model references still resolve to the OpenAI-compatible endpoint for users that deliberately need it.
   - Added provider resolution regressions for explicit OpenAI-compatible MiMo, bare MiMo model defaults, and automatic MiMo provider selection.

26. Hardened TUI terminal-state handling:
   - `TUIRuntime.handleSubmit()` now treats `aborted`, `context_blocked`, and `max_turns_reached` as terminal states instead of always marking the turn as successful after the engine stream closes.
   - Partial streamed assistant output is still preserved, while cancellation/context messages remain visible as system-status messages.
   - Added TUI runtime regressions proving abort, context-blocked, and max-turns events are not overwritten by `Turn completed`.

27. Hardened REPL runtime observability:
   - Interactive REPL runs now render `context_blocked`, `compact_failed`, `token_warning`, `aborted`, `max_turns_reached`, and `goal_continue` events instead of silently ignoring important runtime state changes.
   - REPL worker status subscriptions now include `coordinator:worker:cancelled`, matching the coordinator cancellation event emitted by sub-agent orchestration.
   - Added pure rendering regressions in `src/services/repl.test.mjs` so terminal/error/cancellation status lines remain visible to interactive users.

28. Hardened `FileReadTool` resource boundaries:
   - `FileRead` now streams text instead of loading the whole file into memory before slicing lines.
   - Requested line limits are clamped to the product maximum, and oversized single lines are shortened before entering tool output/context.
   - Binary-looking files are rejected before UTF-8 decoding, with metadata that identifies the binary guard.
   - Reads stop after a fixed scan budget and expose `scanTruncated`/`lineTruncated` metadata so callers can distinguish file scan limits from output shortening.
   - `FileRead` now honors the active `AbortSignal`, returning a structured aborted result when a turn is cancelled.
   - Added `src/tools/FileReadTool.test.mjs` regressions for bounded reads, limit clamping, binary rejection, cancelled parent signals, oversized single-line files, scan limits, and line truncation metadata.

29. Hardened provider connection retry and cancellation behavior:
   - Provider stream creation now uses the shared retry service for pre-output connection failures only, so transient 429/5xx/network failures can recover without replaying partial streamed output.
   - Anthropic and OpenAI SDK internal retries are disabled; Chovy owns retry policy, logging hooks, retry counts, and cancellation behavior consistently across providers.
   - OpenAI-compatible SDK requests now receive the active `AbortSignal`, matching the Anthropic path and the rest of the turn-cancellation model.
   - Retry waits can be cancelled by the parent signal, and authentication/client 4xx failures such as bad API keys are not retried.
   - Added `src/services/retry.test.mjs` plus provider regressions for transient server retry, 401 no-retry behavior, `Retry-After` handling, abort no-retry behavior, and OpenAI-compatible signal propagation.

30. Hardened Bash output and startup resource boundaries:
   - `BashTool` now caps combined stdout/stderr capture at a fixed byte budget, terminates commands that exceed it, and returns structured `outputTruncated` metadata instead of letting long logs flood memory or context.
   - Timeout and abort paths now include output-limit metadata and keep the existing single-settlement behavior.
   - Shell startup errors, including invalid configured shells, are converted into tool errors with shell metadata instead of surfacing as process-level failures.
   - Background commands now register process error/close listeners before returning, reducing the risk of unhandled child-process errors.
   - Added `BashTool` regressions for invalid shell startup, output-limit termination, and foreground timeout behavior.

31. Hardened search and edit tools:
   - `GrepTool` no longer builds shell command strings from model-controlled pattern/path/glob input. It invokes `rg`/`grep` with argument arrays and falls back to a bounded JavaScript text search when neither binary is available.
   - `GrepTool` and `GlobTool` now reject search roots that resolve outside the workspace, including symlink-resolved paths, and return bounded results with truncation metadata.
   - `FileEditTool` now performs an internal `checkPathSafety()` guard, rejects binary-looking and oversized files, and writes through `atomicWriteFile()` instead of direct overwrite.
   - `FileWriteTool` now performs the same internal path-safety guard, rejects oversized content, and writes through the atomic write path.
   - Added `src/tools/search-and-edit-tools.test.mjs` regressions for shell-looking grep patterns, workspace search boundaries, result clamping, atomic write metadata, dangerous target rejection, binary edit rejection, and size limits.

32. Hardened web fetch and search tools:
   - `WebFetchTool` now rejects non-HTTP(S), localhost, private-network, link-local, and credential-bearing URL forms before fetching, and performs DNS checks so public-looking hostnames that resolve to private addresses are rejected.
   - Redirects are followed manually with every target revalidated, preventing a safe initial URL from redirecting into local or private infrastructure.
   - Response reads are byte-bounded and output-truncated with metadata, preventing oversized pages from flooding memory or model context.
   - `WebSearchTool` now uses the same safe fetch path for DuckDuckGo HTML search, clamps query/result limits, decodes `uddg` result redirects, and filters unsafe result URLs.
   - The legacy `src/tools/extended/index.mjs` compatibility entry now returns the production WebFetch/WebSearch implementations instead of retaining a second unsafe implementation.
   - Added `src/tools/web-tools.test.mjs` regressions for protocol and private-host rejection, DNS private-address rejection, redirect target validation, response byte limits, credential stripping, ordinary hostname prefix handling, query/result limits, unsafe search-result URL filtering, and abort handling.

33. Hardened LSP/diagnostics command execution:
   - `LSPTool` no longer builds shell command strings from model-controlled file paths. It invokes `ctags`, Node syntax checks, and Python compilation through argument arrays.
   - LSP file targets are constrained to the workspace after symlink resolution, with directories and missing files rejected before command execution.
   - LSP helper processes now have timeout, abort, and output-byte limits with structured metadata so diagnostics cannot hang or flood context.
   - The legacy `src/tools/extended/index.mjs` LSP compatibility entry now delegates to the production LSP implementation while preserving its disabled-by-default flag.
   - Added `src/tools/LSPTool.test.mjs` regressions for shell-looking filenames, JavaScript syntax diagnostics, workspace escape rejection, parent-signal abort handling, and compatibility-entry delegation.

34. Hardened user-facing diff and notebook edit boundaries:
   - REPL and TUI `/diff` now share `runGitDiff()`, which invokes `git diff` through `spawn('git', args)` instead of interpolating user-controlled paths into shell command strings.
   - Diff path arguments are resolved against the active workspace after symlink resolution, reject workspace escapes before spawning git, and cap captured output with truncation metadata.
   - `NotebookEditTool` now performs internal `checkPathSafety()` validation, requires `.ipynb` targets, rejects oversized notebooks and oversized source payloads, validates notebook/cell structure, honors abort signals, and writes through `atomicWriteFile()`.
   - The legacy extended-tool entry now exports the production `NotebookEditTool` instead of retaining a second placeholder implementation.
   - Added `src/git/safeDiff.test.mjs` and expanded `src/tools/search-and-edit-tools.test.mjs` regressions for shell-looking diff pathspecs, workspace-escape rejection, notebook atomic writes, dangerous target rejection, extension validation, and notebook/source size limits.

35. Hardened Git and formatter execution boundaries:
   - `Git.run()` no longer joins argv into a shell command string. It now validates string argv entries and invokes git through `spawn(exe, args)` with timeout and output-byte caps.
   - Git API operations such as empty commits, branch/default-branch checks, status, numstat diff, log, and worktree add/remove now share that argv-safe execution path.
   - `FormatterExecutor` still uses direct argv execution for its main path, and its Windows shell fallback now rejects unsafe metacharacters before invoking `shell: true`.
   - Added `src/git/Git.test.mjs` and `src/formatter/FormatterExecutor.boundary.test.mjs` regressions for shell-looking git arguments, non-string argv rejection, and formatter fallback safety.

36. Hardened synchronous git metadata collection:
   - Added `runGitSync()` as a synchronous argv-safe git helper for startup paths that cannot become async without widening the call graph.
   - `system-prompt/builder.getGitStatus()` now gathers branch, short status, and recent log with `spawnSync('git', args)` instead of shell command strings.
   - `setup/envCheck` now uses the same helper for git availability, repo detection, branch, commit hash, cleanliness, and origin URL checks.
   - Added `src/git/syncGit.test.mjs` regressions for shell-looking git arguments, non-string argv rejection, and system prompt/environment metadata collection through the argv-safe path.

37. Hardened command-template shell output injection:
   - `CommandTemplate` still supports MiMo/Claude-style ``!`command` `` output injection, but the default path now requires the command to pass the same Bash safety classifier used by tool permissions.
   - Unsafe, unknown, compound, write-like, overly long, and excessive shell-injection entries are blocked before execution and replaced with explicit `Command blocked` placeholders.
   - Shell output injection is bounded by command count, command length, timeout, and output byte limits; `allowUnsafeShellOutput` is now an explicit opt-in escape hatch for trusted local templates.
   - Added `src/commands/CommandTemplate.boundary.test.mjs` regressions for allowed read-only injection, write-like command blocking, unsafe compound command blocking, command-count limits, and command-length limits.

38. Hardened generic Shell execution boundaries:
   - `Shell._findExecutable()` now validates executable names and invokes `where`/`which` with argv instead of interpolating names into shell command strings.
   - `Shell.execSync()` now starts the configured shell with `spawnSync(shell, args)` rather than hand-building a nested command string, while preserving shell semantics for trusted caller commands.
   - `Shell.exec()` now has single-settlement behavior, bounded stdout/stderr capture, structured truncation metadata, and process tracking cleanup on timeout/truncation/error.
   - `_killTree()` now validates numeric PIDs and invokes `taskkill`/`kill` with argv, including a direct-PID fallback for non-process-group children.
   - Added `src/shell/Shell.test.mjs` regressions for executable-name boundary checks, argv-based synchronous shell invocation, output truncation, and process tracking cleanup.

39. Hardened MCP local process and JSON-RPC boundaries:
   - Local MCP command configuration now rejects non-string argv entries, empty executables, NUL bytes, excessive argv counts, overlong argv parts, invalid environment keys, non-string environment values, and overlong environment values before any process is spawned.
   - `MCPClient` now starts local MCP servers with `windowsHide: true`, bounds stdout JSON-RPC buffer growth, bounds request payload size before writing to stdin, and rejects oversize requests without touching the child process.
   - MCP child-process errors, exits, disconnects, and stdout overflow now fail all pending JSON-RPC requests immediately instead of leaving callers to hang until timeout.
   - Added MCP regressions for unsafe command/env config rejection, oversized request rejection, stdout-buffer overflow handling, child kill, and pending-request cleanup.

40. Hardened hook executor resource boundaries:
   - Command hooks now reject invalid, empty, or NUL-containing shell commands, validate configured shell strings, and reject oversized JSON input before spawning a process.
   - Command hook stdout/stderr capture is bounded, overflow terminates the hook process, and returned metadata reports truncation instead of letting hook output flood memory or context.
   - HTTP hooks now reject oversized JSON input before fetch, cap response reads, return response truncation metadata, and tolerate non-string configured header values during interpolation.
   - Added hook regressions for oversized command input, command output truncation, oversized HTTP input, HTTP response truncation, non-string header tolerance, and environment header interpolation.

41. Hardened proactive background task execution:
   - `ProactiveAgent` background tasks no longer use CommonJS `require()` inside an ESM module or hard-code `bash -c`; they now reuse the product shell resolver and spawn with argv, `windowsHide`, and a validated working directory fallback.
   - Background tasks now reject invalid/empty/NUL commands, bound captured output, expose output byte/truncation metadata, and terminate over-limit tasks without returning before the child process exits.
   - Cancellation and timeout paths now use single-settlement task lifecycle handling, kill the child process, wait for process close before emitting terminal task events, and preserve `cancelled`/`timedOut` status.
   - Added proactive task regressions for successful shell execution, cancellation preserving cancelled status, output-limit truncation, timeout handling, and invalid command rejection.

42. Hardened TUI shell command execution:
   - TUI `!` commands no longer use `exec(command, { shell: true })`; they now reuse the product shell resolver and spawn the selected shell with argv, bounded output, `windowsHide`, and a validated working directory fallback.
   - TUI shell execution now has single-settlement behavior, timeout and interrupt metadata, invalid command rejection, output truncation metadata, and formatted user-visible truncation/timeout/interruption messages.
   - Added TUI shell regressions for successful execution, bounded output, timeout handling after child close, interrupt handling, and invalid command rejection.

43. Hardened synchronous executable detection:
   - Formatter and LSP built-in availability checks no longer call `execSync('which ...')`; they now use argv-safe `spawnSync()` helpers with executable-name validation and Windows `where` fallback.
   - `Git.gitExe()` no longer calls `execSync('where git')`; Windows git discovery now invokes `where` with argv and falls back to `git` if discovery fails.
   - Swarm backend detection no longer uses CommonJS `require()` or `execSync('tmux -V')` inside an ESM module; tmux availability is checked with argv-safe `spawnSync('tmux', ['-V'])`.
   - Added executable-detection regressions for shell-looking formatter/LSP executable names and swarm backend detection behavior.

44. Hardened auxiliary local process boundaries:
   - `SSHClient` was normalized from an invalid UTF-8 module to clean ESM and now invokes `ssh`/`scp` with argv arrays, validates host/user/port/command/path/key input before spawning, and bounds output and timeout behavior.
   - `VoiceInput` was normalized from invalid UTF-8, validates audio path and language values, starts `whisper` with argv arrays, bounds stdout/stderr capture, and terminates hung or over-limit transcription processes.
   - `Daemon` was normalized from invalid UTF-8, removed CommonJS `require()` from the ESM module, validates command/argv/pid boundaries, hides child windows, uses safe log streams, and exposes injectable spawn/kill hooks for deterministic tests.
   - REPL and TUI clipboard commands now share `src/utils/clipboard.mjs`, using argv-safe `spawnSync()` candidates instead of direct shell command strings.
   - REPL startup was repaired after legacy mojibake display glyphs broke JavaScript string boundaries; the context progress bar and provider indicators now use ASCII-safe display text.
   - Added regressions for SSH command boundaries, voice timeout/output limits, daemon lifecycle boundaries, and clipboard fallback behavior.

45. Hardened checkpoint pressure and size behavior:
   - `AutoCheckpoint` still supports interval-based checkpointing, but can now checkpoint early under token pressure, when forced, or before compaction.
   - `CheckpointManager` now bounds checkpoint markdown to a release budget, truncates oversized sections with explicit markers, and preserves critical `activeIntent` and `nextAction` before less-important long-session details.
   - String checkpoints are bounded with UTF-8-aware truncation so corrupted byte sequences are not introduced while enforcing size limits.
   - Added regressions for token-pressure checkpointing, forced/pre-compaction checkpointing, oversized object checkpoints, critical-field preservation, and string checkpoint size bounds.

46. Hardened Bash permission and read-only classification boundaries:
   - Explicit Bash allow rules are now applied only after structural shell safety gates, so allow rules do not silently bypass unsafe environment assignments, command substitution, process substitution, output redirection, or compound subcommand inspection.
   - Deny and ask rules remain ahead of allow rules, preserving stricter operator intent.
   - `BashTool` read-only/concurrency classification now matches command prefixes only on command boundaries, preventing commands such as `lsfoo` or `git statusx` from being treated as read-only.
   - Added regressions for allow/ask/deny precedence, config-level Bash allow behavior through `PermissionContext`, structural confirmation gates, and BashTool read-only command-boundary classification.

47. Added full-screen TUI failure-rendering coverage:
   - TUI layout tests now render `TUIApp` output directly without entering the real terminal alternate screen.
   - Abort turns are verified as visible failure state with the error mascot scene, `[abort]` message marker, and cancellation text in the rendered full-screen layout.
   - Runtime provider errors are verified as visible failure state with the error mascot scene, `[error]` message marker, and provider error text in the rendered full-screen layout.

48. Hardened npm publication metadata and prepublish gates:
   - Added an MIT `LICENSE` file and declared `"license": "MIT"` in `package.json`.
   - Added `LICENSE` to the package file whitelist and synchronized the package lock metadata.
   - Added `prepublishOnly` so npm publication runs `node scripts/verify.mjs` before a package can be published.
   - Extended `scripts/verify.mjs` to reject missing release files locally and in `npm pack --dry-run --json` output.

49. Excluded invalid/internal audit artifacts from market release packages:
   - Narrowed the `package.json` docs whitelist to product-facing markdown and compose docs instead of publishing the whole `docs/` tree.
   - `docs/external-audits/` remains available in the worktree for internal follow-up, but is now rejected by package validation so invalid/reference-only audit logs and process metadata cannot ship in the npm tarball.

50. Removed provider key leakage from the example environment template:
   - Replaced the historical non-empty `MIMO_API_KEY` value in `.env.example` with an empty placeholder and normalized the template text to valid ASCII.
   - Redacted the leaked value from the internal packaging audit note.
   - Extended `scripts/verify.mjs` with an `env-example` gate that rejects non-placeholder provider keys in `.env.example`.

51. Removed the generic published `agent` bin name:
   - The npm package now publishes `chovy`, `chovy-agent`, `chovy-tui`, and `chovy-ppt`, avoiding collisions with unrelated global `agent` commands.
   - CLI help now renders `Usage: chovy`, and install smoke verifies the branded bin set from a real tarball install.
   - `scripts/verify.mjs` now rejects reintroducing the generic `agent` bin while requiring the branded bins.

52. Tightened npm package market metadata and tarball scope:
   - Added a package description, release keywords, and an explicit `engines.node` range aligned with the documented Node.js 20 requirement.
   - Extended `scripts/verify.mjs` so product metadata regressions fail before publication.
   - Excluded `src/**/*.test.mjs` and `src/**/__tests__/` from npm package output while keeping the local test suite in the repository.
   - Package dry-run validation now rejects test files and test directories in the release tarball.

53. Aligned product version and runtime requirement surfaces:
   - Added `src/version.mjs` as the shared product name, product version, Node floor, and package engine range source used by CLI/TUI/runtime tests.
   - `bin/agent.mjs`, `src/tui/runtime/TUIRuntime.mjs`, and `bin/ppt.mjs` now read the package-aligned product version instead of hard-coded divergent version strings.
   - Runtime environment checks now enforce the documented Node.js 20 floor instead of accepting Node.js 18/19 while package metadata requires Node.js 20.
   - REPL header rendering now shows the current Chovy Code brand/version and ASCII-safe provider/model labels instead of stale branding and mojibake text.
   - Added version/runtime tests covering package metadata alignment, TUI version alignment, Node.js 20 rejection, and REPL header branding.

54. Removed fake-success semantics from actor/workflow status handling:
   - `SpawnManager` and `Coordinator` now persist successful worker completion as `completed` instead of overloading `idle` as a terminal success state.
   - `ActorStore.recoverOrphans()` now marks orphaned pending/running actors as `failed` with an explicit recovery result instead of writing `idle` plus a failure marker.
   - `SpawnManager` now treats missing provider configuration as a real failed actor record instead of returning an empty stub run.
   - `WorkflowTool` now returns stable `session:actor` run IDs, validates malformed run IDs, looks up status/wait/cancel against the actual stored session, and keeps background managers alive until the background actor reaches idle cleanup.
   - `ActorTool` now reports spawn failures as tool errors, preserves background managers until idle cleanup, and renders camelCase actor records without `undefined` IDs.
   - Added actor/workflow tool regressions for stable run IDs, status lookup, malformed run IDs, spawn failure reporting, field rendering, and background manager cleanup.

55. Removed fake MCP execution from the legacy compatibility client:
   - `src/services/mcp/client.mjs` now delegates local stdio connections to the production MCP client instead of fabricating connected state or fake tool results.
   - Unsupported remote transports now fail explicitly, and tool calls require a real connected client.
   - Added compatibility-client regressions covering disconnected calls, unsupported transports, and local-client delegation.

56. Removed fake Dream/Distill completion paths:
   - `DreamManager` still returns a successful no-op when memory and session signals are empty, but non-empty signals now require a configured LLM and valid consolidation JSON before `MEMORY.md` is rewritten.
   - `DistillManager` still returns a successful no-op when there are no recent sessions, but recent sessions now require a configured LLM and valid shortlist JSON before skill generation is reported as complete.
   - `DreamTool` and `DistillTool` now propagate manager failures as tool errors instead of rendering failed background work as ordinary metadata-only output.
   - Added regressions for no-LLM-with-signals, invalid model JSON, and tool-level error propagation.

57. Extended durable writes to generated user assets:
   - `DreamManager` now writes generated project `MEMORY.md` through `atomicWriteFile()` instead of direct overwrite.
   - `DistillManager` now writes generated skill `SKILL.md` files through `atomicWriteFile()` instead of direct overwrite.
   - `TodoWriteTool` now writes and appends `TODO.md` through `atomicWriteFile()` instead of direct overwrite.
   - Added regressions proving Dream, Distill, and Todo writes leave no temporary files behind after successful writes.

58. Extended durable writes to persistent state files:
   - Auth credentials, conversation JSON files, command history, JSON storage, TUI config, and default `AGENTS.md` generation now write through `atomicWriteFile()` instead of direct overwrite.
   - `ConversationStore` now accepts an injectable `storeDir`, so persistence tests and embedders can isolate state instead of touching the user home directory.
   - `CommandHistory.save()` now creates `dirname(filePath)` directly instead of relying on the awkward `join(filePath, '..')` form.
   - `SessionManager` now honors `CHOVY_DATA_DIR`/`MIMOCODE_DATA_DIR` for deterministic isolated runtime state, including child-process CLI smoke tests.
   - Added `src/state-durability.test.mjs` regressions proving credentials, conversations, history, JSON storage, TUI config, and generated rules write correct content without leaving atomic temp files behind.

59. Hardened Grep fallback behavior in restricted environments:
   - `GrepTool` already avoided shell string interpolation; it now also falls back to bounded JavaScript search when `rg`/`grep` cannot be spawned because of missing binaries or platform/sandbox `EPERM`/`EACCES` restrictions.
   - The fallback preserves workspace boundary checks, max-result clamping, binary-file skipping, and truncation metadata.
   - Grep tests now pass in Windows restricted environments where process spawning can fail synchronously.

60. External model audit status:
   - A first attempt to run 10 parallel external audits exposed the CLI precedence bug above: requests with `--model deepseek/... --mode plan` were incorrectly routed to configured MiMo/build.
   - After fixing precedence, `DEEPSEEK_API_KEY` was correctly read from the process environment, but the supplied key was rejected by DeepSeek with `401 Authentication Fails`; therefore no DeepSeek audit result is currently valid evidence.
   - Files under `docs/external-audits/` from the earlier misrouted run must be treated as invalid/reference-only until rerun with a valid DeepSeek key or an explicitly approved available provider.

## Verification Evidence

- `npm run verify` passes, including syntax checks, `.env.example` secret checks, package metadata checks, full tests, dependency audit, provider smoke, install smoke, and package dry-run validation.
- The release gate now fails on invalid UTF-8 text files, and the current `bin/`, `src/`, `scripts/`, and `docs/` scan passes after normalizing legacy mojibake files that could break ESM parsing or packaging tools.
- The release gate now fails when `.env.example` contains real provider API key values instead of empty or documented placeholder values.
- The release gate now fails on CommonJS `require` calls inside `.mjs` modules, and the current scan passes after removing the remaining ESM-incompatible require usage from runtime modules.
- `npm audit --audit-level=moderate` reports 0 vulnerabilities.
- `scripts/provider-smoke.mjs` confirms the provider stream adapter handles an offline OpenAI-compatible stream without leaking an empty `tools` field.
- Live MiMo Anthropic-compatible smoke checks pass for both the explicit model path, `node scripts/provider-smoke.mjs --live --model mimo_anthropic/mimo-v2.5-pro`, and the automatic provider-selection path, `node scripts/provider-smoke.mjs --live --attempts 3`, proving the current configured MiMo key, network path, Anthropic-compatible provider adapter, provider discovery, and stream parser work end-to-end.
- One parallel automatic live run returned empty text with stop/usage events only; the live gate now retries with diagnostics and still rejects empty completions instead of masking provider-side empty streams.
- A later MiMo live matrix run exposed a too-small smoke response budget: the endpoint returned `stop_reason: max_tokens` with only a thinking block at 16 tokens. The smoke budget is now 128 tokens, and `query()` has a tested final-message text fallback for providers that omit `text_delta` but include final text blocks.
- `npm run smoke:providers:matrix` passes on this machine with MiMo Anthropic-compatible configured, skipping the five providers whose keys are not present. Strict matrix mode remains the required evidence before advertising those skipped providers as release-validated.
- `node scripts/provider-smoke.mjs --matrix --strict --attempts 5` currently fails as a market-release gate because only `mimo_anthropic/mimo-v2.5-pro` is configured and passes live smoke; Anthropic, DeepSeek, GLM, Kimi, and MiniMax fail with missing API-key diagnostics. This is an external credential/readiness blocker for advertising those providers, not a local regression.
- The OpenAI-compatible `mimo/mimo-v2.5-pro` live smoke is not validated: one run returned extra text after `OK`, and a later event-level check produced only `message_complete` without `text_delta`. Treat that endpoint as requiring provider/adapter follow-up before advertising it as release-supported.
- Provider resolution tests prove default MiMo routing now chooses the validated `mimo_anthropic` endpoint while preserving explicit `mimo/...` access to the OpenAI-compatible endpoint.
- `scripts/install-smoke.mjs` confirms installed package bins are runnable from a tarball install.
- The current suite reports 755 tests passing across 147 suites, 0 failing.
- New tests cover provider-level multi-tool streaming, query-level aggregation, AgentLoop parity, orchestration abort handling, and BashTool shell/abort behavior.
- BashTool tests cover command-boundary read-only/concurrency classification, shell resolution, startup failure handling, timeout behavior, abort-before-start behavior, output-limit termination, shell metadata, and exit-code metadata.
- Provider retry tests cover controlled pre-output stream creation retry, disabled SDK-internal retry policy, 401 no-retry behavior, OpenAI-compatible abort signal propagation, Retry-After delay parsing, and cancellable retry waits.
- FileRead tests cover streaming bounded reads, product limit clamping, binary-file rejection, parent-signal cancellation, scan-budget truncation, and long-line output shortening.
- Grep/Glob tests cover shell-looking grep patterns that must not execute as commands, workspace-contained search roots, max-result clamping, bounded returned file lists, and truncation metadata.
- Grep tests also cover restricted process-spawn environments by requiring fallback to bounded JavaScript search when `rg`/`grep` cannot start.
- FileEdit/FileWrite tests cover internal path-safety rejection, atomic write metadata, binary edit rejection, oversized edit/write rejection, and unchanged dangerous targets.
- Git diff tests cover shell-looking pathspecs passed as argv data and workspace-escape rejection before spawning git.
- Git API tests cover shell-looking commit arguments passed as argv data and non-string argument rejection before spawning git.
- Synchronous git tests cover shell-looking commit arguments, non-string argv rejection, and system prompt/environment metadata collection through argv-safe git.
- Formatter execution tests cover unsafe Windows shell fallback rejection while preserving fallback for ordinary spaced paths.
- CommandTemplate tests cover read-only shell output injection, default blocking of unknown/write-like commands, unsafe compound command blocking, command-count limits, and command-length limits.
- Shell tests cover safe executable lookup, argv-based synchronous shell startup, output truncation, and process tracking cleanup.
- MCP tests cover local command/env boundary validation, oversized request rejection, stdout-buffer overflow handling, pending-request cleanup, and compatibility with MiMo MCP config normalization.
- Hook executor tests cover command hook input bounds, command output truncation, HTTP hook input bounds, HTTP response truncation, non-string header tolerance, and environment header interpolation.
- ProactiveAgent tests cover resolved-shell background execution, child-process cancellation, output-limit truncation, timeout handling, and invalid command rejection.
- TUI ShellExecutor tests cover resolved-shell execution, output-limit truncation, timeout handling, interrupt handling, invalid command rejection, and user-visible truncation formatting.
- Executable detection tests cover shell-looking formatter/LSP executable names, argv-safe Git executable discovery, and swarm backend detection behavior.
- NotebookEdit tests cover internal path-safety rejection, `.ipynb` extension enforcement, atomic write metadata, invalid/dangerous target rejection, oversized notebook rejection, and oversized source rejection.
- WebFetch/WebSearch tests cover HTTP(S)-only URL validation, localhost/private host rejection, DNS private-address rejection, redirect target validation, response byte limits, credential stripping, ordinary hostname prefix handling, query/result limits, DuckDuckGo `uddg` decoding, unsafe result URL filtering, and abort handling.
- LSPTool tests cover argv-based diagnostics for shell-looking filenames, JavaScript syntax error reporting, workspace escape rejection, parent-signal abort handling, and extended-tool compatibility delegation.
- Permission tests cover external directory prefix collisions, realpath/symlink escape rejection, default external FileRead confirmation, explicit external-read allow rules, Bash deny/ask/allow precedence, config allow not bypassing structural shell confirmation gates, read-only command token-boundary matching, command substitution, process substitution, unsafe environment assignments, single-ampersand chains, append/tee writes, and tool safety override behavior.
- Event contract tests cover QueryEngine, query-forwarded events, tool orchestration events, CLI JSONL wrapper events, representative valid samples, and missing-field rejection.
- Context stress tests cover large transcript compaction, tool-result truncation, and budgeted context rebuilding under pressure.
- Checkpoint tests cover token-pressure auto-checkpointing, pre-compaction/forced checkpoint triggers, bounded checkpoint markdown, critical-field preservation, and UTF-8-safe truncation.
- Persisted-memory soak tests cover SQLite-backed large project/global memory reload, category-aware context retention, and legacy markdown path containment under the target project.
- Durable-write tests cover atomic replacement, fsync-backed file replacement, checkpoint/memory markdown persistence, and repeated manager-level overwrites.
- Sub-agent cancellation tests cover signal propagation from coordinator tooling to workers, cancelled actor persistence, completed/failed terminal status semantics, orphan recovery failure marking, stable workflow run IDs, and background manager cleanup.
- Dream/Distill tests cover successful no-op behavior for genuinely empty inputs, failure instead of fake completion when inputs exist without a configured LLM, invalid JSON rejection, and tool-level `isError` propagation.
- Generated asset tests cover atomic `MEMORY.md`, `SKILL.md`, and `TODO.md` writes with no temporary files left after successful writes.
- State durability tests cover atomic credentials, conversation store, command history, JSON storage, TUI config, and default rules writes, including isolated state directories for test and embedded runtimes.
- CLI tests cover explicit command-line model/mode precedence over config defaults and JSONL preflight error stability.
- Actor tests cover long-running `SpawnManager` cancellation, signal abort delivery, and safe background cleanup.
- TUI runtime and layout tests cover terminal abort/context/max-turn handling plus full-screen abort/error failure rendering, so interrupted or failed turns are not shown as successful completions.
- REPL runtime rendering tests cover terminal engine status, compaction failure warnings, goal-continuation notices, and cancelled worker status output.
- SSH, Voice, Daemon, and Clipboard tests cover argv-safe process boundaries, local validation, timeout/output limits, daemon pid lifecycle, and clipboard candidate fallback.
- Package validation reports 300 product-facing files only, required release files present, and no forbidden paths, test files, test directories, or internal external-audit artifacts.

## Next Deep Refactor Plan

1. Rerun the requested 10 external model audits with a valid DeepSeek key, or with an explicitly approved available provider.
2. Provide valid release-provider keys and rerun `node scripts/provider-smoke.mjs --matrix --strict --attempts 5`; current strict evidence is 1 pass and 5 missing-key failures. Resolve the OpenAI-compatible MiMo endpoint before listing it as validated.
3. Normalize garbled legacy Chinese comments in touched modules only when editing those modules for behavior, avoiding broad noisy churn.

## Current Product Readiness Assessment

This pass materially improves runtime reliability, protocol correctness, cancellation, provider retry determinism, cross-platform shell execution, Bash output resource safety, Bash permission precedence safety, generic shell execution safety, MCP local process safety, hook executor resource safety, proactive background task process safety, TUI shell command process safety, synchronous executable-detection safety, SSH/voice/daemon auxiliary process safety, permission boundary safety, FileRead resource safety, Grep/Glob search safety and fallback behavior, FileEdit/FileWrite/NotebookEdit write safety, WebFetch/WebSearch network safety, LSP command safety, REPL/TUI diff command safety, Git API command safety, synchronous git metadata safety, formatter fallback safety, command-template shell injection safety, checkpoint pressure/size safety, packaging hygiene, npm publication metadata, runtime version consistency, dependency security, provider smoke coverage, public event contracts, context stress coverage, persisted memory behavior, durable markdown/state writes, sub-agent cancellation propagation, CLI precedence, actor/workflow terminal-state correctness, background actor cleanup, TUI terminal-state correctness, full-screen TUI failure rendering, REPL runtime observability, and verification. The project is substantially closer to product readiness, with automated release gates now covering tests, audit, offline provider smoke, install smoke, package metadata, package contents, exclusion of test sources, and exclusion of internal audit artifacts. Remaining maturity work is a valid external model audit rerun and opt-in live provider validation across the advertised provider matrix.
