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

61. Normalized permission-mode aliases across CLI, REPL, TUI, sub-agents, and coordinator defaults:
   - Legacy and user-facing spellings such as `bypass`, `bypass-permissions`, `accept`, `accept-edits`, `dontask`, and `dont-ask` now normalize to the canonical permission modes in `src/permissions/PermissionMode.mjs`.
   - `--dangerously-skip-permissions`, single-shot run defaults, sub-agent defaults, coordinator defaults, REPL permission changes, and TUI runtime permission changes now consistently use `bypassPermissions` instead of mixing canonical and legacy values.
   - Regression coverage verifies alias normalization and `PermissionContext` mode handling, reducing the chance that a UI surface silently runs with a different permission posture than the caller requested.

62. Extended durable writes to orchestration artifacts and interactive outputs:
   - Compose spec/plan/transcript/verification artifacts now write through `atomicWriteFile()` instead of direct file replacement.
   - SpawnManager and Coordinator transcript initialization now write atomically before subsequent append streaming begins.
   - Daemon pid files, REPL exports, and REPL `CLAUDE.md` initialization now write atomically, avoiding half-written operational state after process interruption.
   - Tests assert successful actor/coordinator/daemon writes leave no atomic temporary files behind.

63. Refreshed contributor-facing project instructions:
   - `AGENTS.md` now documents the real Node test runner setup, `npm test`, `npm run verify`, branded package bins, current provider routing behavior, placeholder-only `.env.example`, and current release gotchas.
   - Stale claims about no tests, bash-only Windows behavior, missing `pptxgenjs`, and real API keys in `.env.example` were removed.

64. Extended atomic replacement to generated PPT assets:
   - Added `atomicWriteWithTempFile()` for producers such as `pptxgenjs` that need to write their own file bytes instead of accepting an in-memory string.
   - The helper keeps the final extension on the temporary file, which is required by `pptxgenjs` to produce a `.pptx` archive correctly before atomic rename.
   - Both `bin/ppt.mjs` and `src/tools/ppt-generator.mjs` now generate PPT output through the atomic temporary-file path.
   - A real `chovy-ppt` smoke run verifies `.pptx` generation succeeds and leaves no temporary files behind.

65. Removed silent transcript-loss success from SpawnManager:
   - Actor transcript directory creation and transcript initialization now fail the actor explicitly instead of being swallowed by `catch {}`.
   - Transcript append failures during streamed sub-agent output now mark the actor as `failed` instead of returning `completed` with missing audit output.
   - Regression coverage proves an unwritable actor transcript root persists a failed actor status with a diagnostic message.

66. Removed fake-empty tool arguments and clarified MCP transport boundaries:
   - OpenAI-compatible streamed tool-call arguments now fail on malformed JSON instead of silently becoming `{}` and executing a tool with the wrong parameters.
   - Runtime MCP remote connections now report that remote transports are unsupported and point users to local stdio MCP servers, matching the compatibility-client behavior.
   - README and release readiness docs now state that current MCP runtime support is local stdio only, while remote config parsing is compatibility scaffolding rather than a supported transport.

67. Removed silent MCP config loss in the compatibility loader:
   - `loadMCPConfig()` now returns `{}` only when `.chovy-code/mcp.json` is absent; malformed JSON or non-object config files fail with a path-specific diagnostic instead of making configured MCP servers appear to vanish.
   - `createClientsFromConfig()` now rejects non-object top-level configs and non-object server entries before constructing compatibility clients.
   - Regression coverage locks both malformed-file and invalid-shape failures.

68. Removed silent legacy project config loss:
   - `ProjectManager.getConfig()` now returns `{}` only when `.cc/config.json` is absent; malformed JSON or non-object config files fail with a path-specific diagnostic instead of being treated as an empty config.
   - Added project-manager regressions for absent, valid, malformed, and invalid-shape legacy project configs.

69. Hardened legacy team mailbox/config persistence:
   - `src/coordinator/teamSystem.mjs` now supports `CHOVY_TEAMS_DIR` so tests and embedded runtimes can isolate team state instead of touching the user's home directory.
   - Team config and mailbox writes now use fsync-backed synchronous atomic replacement while preserving the existing synchronous API surface.
   - Malformed or non-array mailbox JSON now fails explicitly and is not overwritten by a new empty mailbox, preventing silent message loss.
   - Team and mailbox names now reject path separators and traversal-like values before filesystem access.

70. Removed silent Worktree metadata loss:
   - `Worktree.list()` still ignores genuinely absent `worktree.json` files, but malformed or invalid-shape metadata now fails with a path-specific diagnostic instead of disappearing from the list.
   - `Worktree.getMetadata()` now returns `null` only for missing metadata; corrupt metadata raises a clear error so callers do not mistake storage damage for a missing worktree.
   - Regression coverage locks malformed JSON and invalid metadata-shape behavior.

71. Removed silent FileSnapshot safety-net loss:
   - File snapshot history, global snapshot lookup, stats, and cleanup now parse metadata through a shared validator instead of skipping malformed `.meta.json` files.
   - Snapshot metadata must be an object with required `id`, `filePath`, `backupPath` for non-empty snapshots, and numeric `timestamp`, so damaged restore records fail with a path-specific diagnostic.
   - `getContent()` and `diff()` now return `null` only when the snapshot ID is absent; if a snapshot exists but its backup/original file is unreadable, the underlying filesystem error is surfaced instead of being rendered as missing content.
   - Regression coverage proves malformed snapshot metadata and missing backup content fail explicitly.

72. Removed silent config file-reference loss:
   - `ConfigLoader` still resolves `{file:...}` relative to the config file path, but unreadable referenced files now raise a diagnostic with both the original reference and resolved path instead of substituting an empty string.
   - This prevents missing API-key/secret files from degrading into empty runtime credentials that are much harder for users to diagnose.
   - Regression coverage locks successful relative secret-file resolution and explicit missing-file failure.

73. Removed silent persisted-state reset on damaged local files:
   - `Auth`, `CommandHistory`, `JSONStorage`, and `TUIConfig` now treat missing files as empty/default state but fail explicitly on malformed JSON or invalid top-level shape.
   - Credential updates now read and write successfully before mutating the in-memory credential cache, so a damaged `credentials.json` is not half-applied or overwritten.
   - JSON storage and TUI config remember failed loads and refuse later writes to the same file unless the caller explicitly resets/clears state, preventing accidental overwrite after an upstream catch.
   - Regression coverage proves damaged credentials, history, generic JSON storage, and TUI config files preserve their original bytes and report path-specific diagnostics.

74. Hardened session import as a user-data boundary:
   - `SessionManager.importSession()` now parses malformed import JSON with a source-specific diagnostic and validates the full import shape before creating any database rows.
   - Session imports now write through a single `SessionStore.transaction()`, so a failure while persisting messages or parts rolls back the imported session instead of leaving partial history.
   - Import metadata and message metadata are preserved through the new import path while parent message IDs are remapped only after source IDs are known.
   - Regression coverage proves malformed string/file imports fail clearly, invalid message shapes create no session, and persistence failures roll back the transaction.

75. Hardened share file integrity and import semantics:
   - `SessionSharer` now computes and verifies share checksums with one canonical serialized form, requires a string checksum, and rejects tampered or checksum-stripped share files.
   - Share IDs are restricted to safe `share_*` identifiers before filesystem access, preventing path traversal through `load()` and `import()`.
   - Share file loading now validates JSON shape down to message/part entries, checks that the embedded share ID matches the requested ID, and reports malformed JSON with the file path.
   - Share import now uses the real `SessionStore` message/part API inside a transaction instead of passing unsupported `content` fields to `addMessage()`.
   - Regression coverage proves generated shares load successfully, tampering and missing checksums fail, unsafe IDs are rejected, malformed share JSON and invalid nested message/part shapes fail explicitly, and imported shares restore message parts.

76. Removed silent memory-file loss on real I/O failures:
   - `MemoryManager`, `NotesManager`, `CheckpointManager`, and `TaskProgressManager` now treat missing markdown files as empty/missing state but fail explicitly on other read/delete errors.
   - Memory and notes append paths no longer catch every read error and then overwrite the target as if it were empty, preventing unreadable existing context from being silently replaced.
   - Checkpoint and task-progress reads no longer turn real filesystem failures into `null`, so callers do not confuse damaged or inaccessible session state with genuinely absent state.
   - Regression coverage uses directory-backed target paths to prove read/delete failures surface with path-specific diagnostics while missing-file behavior remains backward compatible.

77. Hardened SessionStore JSON column diagnostics:
   - Session, message, and message-part JSON columns now parse through a shared diagnostic helper that reports table, column, row id, and database path when SQLite state is damaged.
   - Message usage updates now reserialize existing `error` and `metadata` objects when those fields are not being changed, instead of passing parsed objects back into SQLite text columns.
   - File history and worktree metadata now use the same structured row-mapping path, so session recovery returns metadata objects consistently instead of raw JSON strings.
   - Regression coverage corrupts `session.metadata`, `message.error`, `message_part.data`, `file_history.metadata`, and `worktree.metadata` directly in SQLite and proves each failure is path-specific; another regression proves token-only updates preserve existing message JSON fields.

78. Hardened ActorStore tool metadata diagnostics:
   - `ActorStore` now keeps its database path and parses actor `tools` JSON through a diagnostic helper instead of a raw `JSON.parse` call.
   - Corrupt actor tool metadata now reports the actor id, session id, and actor database path, so background-subagent state damage is actionable during status/list/recovery workflows.
   - Regression coverage proves structured tool metadata round-trips and corrupt `actors.tools` state fails explicitly without polluting active-actor list tests.

79. Hardened ConversationStore load diagnostics:
   - `ConversationStore.load()` now treats a missing store directory as empty state but fails explicitly on malformed or structurally invalid conversation files instead of silently dropping damaged history.
   - Conversation JSON parse failures include the file path and original parser message; invalid top-level shapes, blank/missing ids, and non-array `messages` fields report targeted diagnostics.
   - Regression coverage proves missing directories remain compatible, malformed JSON fails loudly, and invalid conversation file shapes are rejected before history is accepted into memory.

80. Hardened agent memory file I/O and writes:
   - Agent memory reads and directory listing now preserve missing-file/missing-directory semantics but fail explicitly on real filesystem errors instead of treating inaccessible memory as empty state.
   - Agent memory saves now use a synchronous fsync-backed atomic replacement path, so interrupted writes do not leave partially written memory markdown in place.
   - Agent memory delete failures now surface path-specific diagnostics instead of being logged and ignored, preventing cleanup failures from being mistaken for successful deletion.
   - Regression coverage proves atomic write/read/list/delete behavior, read/save/delete failures against invalid memory file paths, and directory-listing failures against invalid memory directory paths.

81. Hardened SQLiteStorage diagnostics:
   - `SQLiteStorage.get()` now parses stored JSON values through a diagnostic helper that reports the affected key and database path when persisted key/value state is damaged.
   - SQLite storage initialization now fails with a path-specific directory-creation diagnostic instead of swallowing `mkdir` errors and failing later with weaker context.
   - Regression coverage proves normal SQLite value round-tripping, corrupt stored JSON diagnostics, and explicit failure when the target SQLite directory cannot be created.

82. Hardened skill loading diagnostics:
   - Skill source directories still remain optional, and skill folders without `SKILL.md` are still ignored for compatibility, but real directory-listing failures now include the source path instead of being swallowed.
   - Existing `SKILL.md` files now fail explicitly when unreadable or missing the required frontmatter block, preventing broken user/project skills from silently disappearing from the command surface.
   - Regression coverage proves `.mimocode` skills still override legacy skills, missing `SKILL.md` directories remain compatible, malformed skill markdown fails with the file path, and invalid skill source paths fail with the source directory path.

83. Hardened plugin loading diagnostics and entry boundaries:
   - `PluginRegistry` now reports malformed plugin manifests, unreadable manifests, missing entry files, failed dynamic imports, and plugin-root escapes as path-specific load failures instead of logging to stderr and continuing with a partially loaded extension set.
   - Local and project plugin loading now share the same manifest/entry validation path, including object-shape checks and `main` field validation.
   - Plugin entry paths are resolved as file URLs and must stay inside the plugin directory, reducing extension-surface ambiguity and preventing manifest-controlled path escapes.
   - Regression coverage proves local hook execution, project plugin loading through configured `cwd`, malformed manifest diagnostics, missing entry diagnostics, and entry escape rejection.

84. Hardened project detection diagnostics:
   - `ProjectManager.detect()` now treats an existing `package.json` as a real project boundary: malformed JSON, unreadable files, and invalid top-level shapes fail with path-specific diagnostics instead of silently falling back to an unknown project profile.
   - Project file traversal now surfaces directory read failures with the failing path instead of returning a partial file list that could mislead downstream prompts or tooling.
   - Regression coverage proves Node project metadata detection, malformed `package.json` diagnostics, invalid `package.json` shape rejection, and explicit file-list traversal failures.

85. Hardened Claude-compatible custom agent loading diagnostics:
   - Missing `.claude/agents` directories remain compatible, but an existing custom agent directory is now inspected as a real directory boundary instead of being silently ignored when misconfigured.
   - Existing `.md` custom agent files now fail explicitly when unreadable, missing the required frontmatter block, or carrying invalid numeric fields such as `maxTurns`, preventing broken custom agents from disappearing from the agent surface without a clear cause.
   - Regression coverage proves normal `.claude/agents` loading, missing-directory compatibility, malformed agent markdown diagnostics, non-directory path diagnostics, and invalid `maxTurns` rejection.

86. Validated and hardened MiniMax 2.7 OpenAI-compatible streaming:
   - MiniMax provider metadata now uses the live `/v1/models` API identifier `MiniMax-M2.7` as the default model, while keeping `MiniMax-M2.7-highspeed`, `MiniMax-M3`, and legacy model ids available for explicit selection.
   - OpenAI-compatible streaming now strips provider-emitted `<think>...</think>` blocks, including tags split across chunks, before user-visible `text_delta` events and final `message_complete.content` are emitted.
   - The provider smoke release matrix now targets `minimax/MiniMax-M2.7`, and regression coverage proves MiniMax default routing plus cross-chunk think-tag filtering.

87. Pinned this project and live smoke auto mode to MiniMax 2.7:
   - The repository now includes `mimocode.json` with `model: minimax/MiniMax-M2.7`, matching the requested test/runtime provider and avoiding accidental fallback to another configured provider key.
   - `scripts/provider-smoke.mjs --live` now honors `config.model` before automatic provider-key discovery, so project-level model configuration is respected even when multiple provider keys are present.
   - Regression coverage proves live smoke auto mode resolves a project-configured MiniMax model and reports `MINIMAX_API_KEY` when that key is absent, instead of falling through to another provider.

88. Hardened hook configuration and startup snapshot diagnostics:
   - Hook settings sources still remain optional, but existing `settings.json` files now fail with path-specific diagnostics when unreadable, malformed, non-object, or carrying a non-object `hooks` field instead of silently disabling configured hooks.
   - `saveHooksConfig()` now preserves existing settings and refuses to overwrite malformed settings files, preventing a broken config from being replaced by a partial hook-only file.
   - Startup hook snapshots now surface malformed hook sources through the existing `setup()` warning channel, so product startup can remain usable while still telling the user exactly which hook config is broken.
   - `src/hooks/hooksConfig.mjs` was normalized while touched, removing legacy mojibake comments and keeping the module pure ESM/ASCII.
   - Regression coverage proves missing hook config compatibility, malformed hook JSON diagnostics, invalid `hooks` shape diagnostics, save-preservation behavior, malformed-save protection, empty snapshot compatibility, snapshot parse diagnostics, and setup warning propagation.

89. Hardened startup file watcher diagnostics:
   - Optional watch targets still remain compatible when missing, but existing startup watch targets that fail to start now record path-specific diagnostics instead of being swallowed as if configuration watching were active.
   - File watcher callback failures are isolated and recorded through `onError`, so one failing refresh callback does not prevent other registered listeners from seeing the same change event.
   - Runtime watcher errors and watcher shutdown errors are retained in `getWatcherStatus().errors`, making failed hot-reload infrastructure inspectable from product surfaces.
   - `setup()` now forwards watcher startup diagnostics and hook snapshot refresh failures into startup warnings, so users can see when config hot-reload is degraded while the rest of the agent remains usable.
   - Regression coverage proves missing-target compatibility, existing-target watch-start diagnostics, callback failure isolation, watcher status diagnostics, and setup warning propagation.

90. Fixed and hardened the general project `FileWatcher` runtime:
   - `src/watcher/FileWatcher.mjs` now uses callback-style `fs.watch` instead of the async-iterator `fs/promises.watch`, fixing the broken watcher implementation that previously expected `.on('change')` from the wrong API.
   - Watch startup failures, scan failures, and runtime watcher errors are emitted through `watcherError` diagnostics, with optional `error` event emission only when callers register an error listener so product processes are not crashed by unhandled EventEmitter errors.
   - The watcher keeps singleton lifecycle cleanup deterministic through `resetFileWatcher()`, and the module was normalized to clean pure ESM/ASCII while touched.
   - Regression coverage proves initial scan behavior, add/change/unlink events, watch-start failure diagnostics, runtime error diagnostics, optional error listeners, and singleton reset cleanup.

91. Fixed formatter and LSP executable availability probes:
   - Built-in formatter `checkAvailable()` handlers now require `hasExecutable()` to return true before advertising executable-backed tools such as ruff, black, gofmt, rustfmt, cargo fmt, clang-format, ktlint, dart, zig, and shfmt.
   - Built-in LSP `checkAvailable()` handlers now do the same for pyright-langserver, gopls, rust-analyzer, clangd, bash-language-server, vue-language-server, dart, zls, and terraform-ls, preventing missing language tooling from being reported as ready.
   - Pyright probing now checks the actual launched binary `pyright-langserver`, not the related `pyright` CLI, so the LSP startup path and detection path match.
   - Regression coverage uses an empty PATH to prove missing formatter/LSP executables return unavailable instead of silently passing through to later spawn failures.

92. Hardened `LSPClient` protocol framing and process lifecycle:
   - The LSP client now writes and parses standard `Content-Length` framed JSON-RPC messages while retaining newline-delimited JSON compatibility for older tests and lightweight adapters.
   - Incoming framed messages are buffered as bytes, not JavaScript string length, so multibyte paths and diagnostics such as Chinese file URIs do not corrupt frame boundaries.
   - Startup failures, process errors, unexpected exits, request write failures, request timeouts, and explicit disconnects now reject pending requests and preserve the original diagnostic instead of waiting for timeout or being overwritten by cleanup events.
   - Process `error` events are surfaced through `clientError` and only emitted on EventEmitter `error` when a listener exists, avoiding product crashes from unhandled process startup failures.
   - `disconnect()` now terminates the child process, clears buffers, rejects pending requests, and leaves the client in a deterministic disconnected state.
   - Regression coverage proves standard framed initialize/initialized exchange, split frame parsing, multibyte diagnostic parsing, startup error safety, unexpected-exit cleanup, and explicit disconnect cleanup.

93. Hardened command and legacy agent loader diagnostics:
   - Missing global/project command and agent directories remain compatible, but existing command/agent directory paths that are not directories now fail with path-specific diagnostics.
   - Existing command Markdown files and command config entries now fail explicitly when malformed instead of being logged and skipped, preventing broken slash commands from silently disappearing.
   - Existing legacy agent Markdown files and agent config entries now fail explicitly when unreadable or malformed instead of being logged and skipped, matching the stricter custom-agent, skill, plugin, and project-config loading rules.
   - `CommandLoader.mjs` and `AgentLoader.mjs` were normalized to clean pure ESM/ASCII while touched, preserving loading order and public APIs while removing silent `console.warn`-only failure paths.
   - Regression coverage proves missing-directory compatibility, not-a-directory diagnostics, malformed command Markdown diagnostics, malformed command config diagnostics, unreadable agent Markdown diagnostics, and malformed agent config diagnostics.

94. Hardened rules and custom-instruction loading diagnostics:
   - Project, global, legacy global, and Claude-compatible rules still treat genuinely missing optional sources as empty state, but existing rules directories that are not directories and existing rules files that cannot be inspected or read now fail with path-specific diagnostics.
   - `CustomInstructions` now validates configured instruction entries, rejects directory-backed instruction paths, and fails on remote HTTP/timeout/fetch errors instead of logging a warning and silently dropping user-specified system-prompt content.
   - Glob-backed custom instructions now use Node path helpers and imported `readdir()` instead of a slash-only local parser, making the path handling reliable on Windows and deterministic by sorting matched files.
   - `RulesLoader.mjs`, `CustomInstructions.mjs`, and `rules.test.mjs` were normalized to clean pure ESM/ASCII while touched, removing mojibake comments from this prompt-loading boundary.
   - Regression coverage proves missing-rule compatibility, not-a-directory rules diagnostics, local instruction loading, deterministic glob loading, missing local instruction compatibility, directory-backed instruction rejection, invalid instruction entry rejection, and remote instruction failure diagnostics.

95. Hardened user-facing config and TODO write boundaries:
   - `TodoWriteTool` still creates `TODO.md` when absent, but append mode now fails with a path-specific diagnostic when an existing target cannot be read instead of treating the failure as an empty TODO list and overwriting user state.
   - `ConfigTool` now loads project/global config through a validator that distinguishes missing config from malformed JSON, unreadable files, and invalid non-object shapes, preventing `set` or `delete` from replacing damaged config with a new partial object.
   - Config writes and deletes now report atomic-write metadata, while existing redaction behavior continues to hide API keys, tokens, passwords, and sibling secrets from output and tool metadata.
   - `TodoWriteTool.mjs` and `ConfigTool.mjs` were normalized to clean pure ESM/ASCII while touched, keeping the tool state boundary readable and consistent with the rest of the hardened modules.
   - Regression coverage proves TODO atomic writes, append preservation, unreadable TODO target diagnostics, malformed config preservation, invalid config-shape rejection, nested config deletion, atomic metadata, and secret redaction after deletion.

96. Hardened context recovery diagnostics and task-progress rendering:
   - `BudgetedReader` still returns `undefined` for genuinely missing optional context files, but existing context paths that cannot be read as files now fail with path-specific diagnostics instead of being treated as absent memory.
   - `ContextRebuilder` now applies the same missing-vs-damaged distinction to checkpoint, notes, project memory, global memory, persisted task progress, and task-registry loading, preventing damaged recovery state from silently shrinking the system prompt.
   - Persisted per-task progress is now discovered through explicit task-directory listing and file reads rather than glob-only matching, so directory-backed or unreadable `progress.md` paths are diagnosed consistently on Windows and POSIX.
   - Task-list rendering now uses stable ASCII status labels such as `[in_progress]` instead of mojibake/emoji text, reducing prompt noise and avoiding encoding-dependent output in rebuilt context.
   - Regression coverage proves missing context compatibility, directory-backed context read failures, checkpoint read diagnostics, persisted task-progress read diagnostics, task-registry storage-open diagnostics, stable ASCII task rendering, and unchanged normal rebuild/integration behavior.

97. Hardened custom tool loading diagnostics:
   - Missing custom tool directories still remain compatible, but existing custom tool source paths that are not directories now fail with a path-specific diagnostic instead of being treated as empty tool state.
   - Custom tool directory listing failures, malformed dynamic imports, and object exports without callable `execute` or `handler` functions now fail explicitly, preventing broken extensions from silently disappearing from the tool surface.
   - Runtime custom tool registration now rejects non-function handlers, and `createTool()` now requires `execute` to be callable before producing a tool definition.
   - Custom tool dynamic imports now resolve through file URLs and the touched loader/test files were normalized to clean ESM/ASCII, matching the product's no-CommonJS runtime boundary.
   - Regression coverage proves missing-directory compatibility, non-directory diagnostics, malformed module diagnostics, missing handler diagnostics, runtime handler validation, ESM custom tool loading, and unchanged input validation/execution behavior.

98. Hardened runtime MCP manager config diagnostics:
   - `MCPManager.loadConfig()` now rejects non-object top-level runtime MCP config instead of returning silently, matching the stricter compatibility-loader behavior.
   - Individual malformed server entries now fail with the affected MCP server name and original parser diagnostic instead of being logged with `console.warn` and skipped, so configured MCP tools no longer disappear without a product-visible cause.
   - Loaded valid server entries are preserved when a later entry in the same config object is malformed, while the broken entry is not added to the manager state.
   - `MCPManager.mjs` was normalized to clean pure ESM/ASCII while touched, preserving public lifecycle APIs, status reporting, tool conversion, and optional error-event behavior.
   - Regression coverage proves valid config loading, non-object top-level rejection, malformed server diagnostics, partial-load preservation, add/connect behavior, status reporting, and existing MCP client/compatibility boundaries.

99. Hardened project config environment-variable references:
   - `ConfigLoader` now fails explicitly when a config value is a pure `{env:VAR}` reference and `VAR` is unset, instead of substituting an empty string that later looks like an ordinary missing API key or blank endpoint.
   - Existing `{file:...}` diagnostics remain unchanged, so file-backed secrets and environment-backed secrets now both fail at the config boundary with the original source file context.
   - The narrower legacy `VariableSubstitution` helper keeps its previous compatibility behavior for direct callers, while the product config loader takes the stricter path used by provider and runtime setup.
   - Regression coverage proves missing environment references fail during project config loading while existing config, config-tool, and `.mimocode` compatibility behavior remains intact.

100. Hardened database migration runner diagnostics:
   - `MigrationRunner` now derives its default migrations directory from `import.meta.url`, fixing the ESM-incompatible `__dirname` default path.
   - Missing migration directories remain compatible as an empty migration set, but existing invalid migration paths such as file-backed directories now fail with path-specific diagnostics instead of being treated as no migrations.
   - Applied-migration state reads now fail explicitly when the `_migrations` table or database state is damaged, preventing migration history loss from being mistaken for a fresh database.
   - Migration file discovery now uses `fs/promises.readdir()` with dirents and wraps individual SQL file read failures with the affected file path, while preserving transactional application and idempotent skip behavior.
   - Regression coverage proves ordered SQL migration application, idempotent reruns, missing-directory compatibility, non-directory migration-path diagnostics, and damaged applied-state diagnostics.

101. Hardened selective memory recall diagnostics:
   - `MemoryRecall` still treats a genuinely missing project memory directory as no recalled memories, but an existing invalid memory root, unreadable memory header, or unreadable selected memory file now fails with a path-specific diagnostic instead of silently dropping durable context.
   - LLM selector transport/runtime failures still return an empty selection so callers can use keyword fallback, while invalid selector JSON shape now fails explicitly instead of being treated as a valid no-op.
   - `QueryEngine` now publishes `memory:recall:error` with `cwd`, error message, path, and code when per-turn recall fails, while continuing prompt construction so a damaged memory store does not block the active conversation.
   - Regression coverage proves missing-directory compatibility, non-directory memory-root diagnostics, existing-file read diagnostics where the platform can enforce them, selector-failure keyword fallback, invalid selector JSON rejection, and QueryEngine recall-error observability.

102. Hardened QueryEngine context-load observability:
   - `QueryEngine.buildSystemPrompt()` no longer sends persistent-memory load failures to stderr or swallows checkpoint/notes and smart-context rebuild failures without a trace; all three sources now publish structured `memory:context:error` events while preserving prompt construction.
   - Context error events include `source`, `cwd`, `sessionId` where applicable, error message, path, and code, so TUI/REPL/log consumers can diagnose damaged memory state without parsing ad hoc console output.
   - `MemoryManager`, `CheckpointManager`, and `NotesManager` now propagate machine-readable `path` and `code` on wrapped filesystem errors, improving downstream diagnostics while preserving missing-file compatibility.
   - Regression coverage proves persistent-memory, session-context, and smart-context failures are observable through the event bus and do not block prompt construction.

103. Hardened goal-judge observability and shared memory lifecycle:
   - The QueryEngine goal hook no longer swallows judge/provider failures with `catch {}`; failures now publish structured `goal:judge:error` events containing `cwd`, `sessionId`, goal condition, retry counters, error message, and code while preserving the active turn.
   - `QueryEngine.close()` now releases the project-scoped shared memory manager for its `.claude/memory` root, preventing long-lived SQLite handles from surviving after an engine shuts down.
   - `sharedManager` now exposes `closeMemoryManager()` and `MemoryStore.close()` is idempotent, so tests, embedded runtimes, and repeated shutdown paths can cleanly release memory-store resources.
   - Regression coverage proves goal judge failures are observable without forcing a failed turn, and proves matching/non-matching shared memory manager close behavior at the resource-lifecycle boundary.

104. Hardened startup Git metadata diagnostics:
   - `getGitInfo()` still treats non-Git directories as compatible empty Git info, but failures from required Git metadata commands inside a repository now return structured diagnostics instead of an indistinguishable `{}`.
   - Git metadata diagnostics include `cwd`, failing `git ...` command, status, signal, and error text, making startup/runtime Git-state loss actionable without parsing stderr side effects.
   - `setup()` now promotes Git metadata failures to startup warnings while keeping the session usable, so users can see why branch/commit/dirty-state context is unavailable.
   - Regression coverage proves non-Git compatibility, structured repository metadata failures, and user-visible setup warnings through an injected Git runner.

105. Hardened long-session turn boundaries across compaction, persistence, REPL, and TUI:
   - A shared `src/query/turns.mjs` helper now defines prompt-user turns, recent-turn retention, editable-turn listing, and whole-turn deletion, preventing tool-result user messages from being counted as editable prompts.
   - `QueryEngine`, `AgentLoop`, and compact-engine trimming now preserve complete tool-using turns instead of slicing `user -> assistant tool_use -> user tool_result -> assistant` chains by raw message count.
   - Runtime compaction summaries remain owned by `compactSummary`; mutable recent history no longer keeps synthetic summary/ack messages, and empty summarizer output no longer trims live messages.
   - `SessionRuntimeBridge` persists compact summaries as compaction parts and skips synthetic `[Summary]` / `[Previous conversation summary]` user messages when callers accidentally pass `engine.getMessages()` instead of real runtime messages.
   - REPL and TUI history, delete, and rewind flows now operate on the same editable-turn definition, display the compacted-summary boundary without making it editable, and avoid treating tool results as turn numbers.
   - REPL history editing now persists successful delete and rewind operations immediately, matching TUI behavior and preventing resumed sessions from restoring turns that the user already removed on screen.
   - REPL `/branch` now creates and switches to a real forked session instead of only cloning the in-memory message array, matching TUI behavior and preserving compact summaries through `SessionRuntimeBridge`.
   - Regression coverage proves whole tool-using turn deletion, complete recent-turn preservation during compaction, no runtime-history trimming on empty summaries, SessionRuntimeBridge summary round-tripping without synthetic editable turns, REPL/TUI editable-history parity, REPL delete/rewind persistence, and REPL real-session branching.

106. Hardened session forking as an atomic persistence boundary:
   - `SessionManager.forkSession()` now creates the fork session and copies every message/part inside one SQLite transaction, so a mid-copy failure rolls back the new session instead of leaving partial fork history in the session list.
   - Forked sessions now persist first-class lineage through `parentId` and `contextFrom`, while copied messages preserve `error` and `metadata` JSON and remap parent message IDs onto the new message graph.
   - TUI `/branch` now awaits session persistence before forking, matching the REPL's branch semantics and preventing stale in-memory state from being forked if persistence becomes asynchronous.
   - Regression coverage proves failed fork copies leave no partial session behind, successful forks preserve lineage, message metadata, errors, and parent-message links, and TUI branching waits for persistence before calling `forkSession()`.

107. Hardened TUI command persistence and async error boundaries:
   - TUI session-mutating commands now await `runtime.persist()` before reporting success for `/save`, `/clear`, `/compact`, `/rewind`, `/delete`, and `/branch`, so the visible session state no longer races durable storage if the persistence bridge becomes asynchronous.
   - The TUI slash-command dispatcher now awaits asynchronous command handlers such as `/export`, `/memory`, `/recall`, `/dream`, `/distill`, `/compose`, `/diff`, and `/review`, routing late promise failures through the same user-visible `Command error` path as synchronous failures.
   - Regression coverage proves `/save` reports success only after persistence resolves and async command failures render through the TUI error path instead of escaping as unhandled promise rejections.

108. Hardened CLI session export/import as a full recovery boundary:
   - `SessionManager.exportSession()` now exports the complete recoverable session state from `SessionStore.getSessionState()`, including file history, TODOs, and worktree records alongside messages.
   - `SessionManager.importSession()` now preserves safe session-level state from backups, including permission settings, summary counters, archived timestamps, and original session metadata, while storing original parent/context references as import metadata instead of creating invalid local lineage.
   - Imported file-history message references are remapped to the new imported message IDs, and imported file-history, TODO, and worktree records are validated before any database writes so malformed backups fail with path-specific diagnostics instead of partial recovery.
   - Regression coverage proves full state round-tripping, side-table message-id remapping, original lineage metadata preservation, and pre-transaction rejection for malformed side-table imports.

109. Hardened session database startup migrations for existing installs:
   - `SessionStore.init()` now creates missing tables, applies forward-compatible column migrations, then creates indexes, so old local session databases can be opened by newer binaries without failing on indexes or prepared statements that reference newer columns.
   - Legacy `message_part` rows that predate the `session_id` column are backfilled from their owning message before runtime restore paths query parts by session.
   - Upgraded `message_part` tables are rebuilt when needed so old databases regain the same `NOT NULL`, primary-key, and foreign-key constraints as fresh installs instead of remaining in a relaxed post-`ALTER TABLE` shape.
   - Unrecoverable orphaned legacy parts are dropped during migration before constraints are restored, preserving reachable conversation history while preventing invalid rows from blocking startup.
   - The migration path covers session lineage, archive/summary/permission metadata, message metadata and cache-token columns, message-part timestamps, file-history metadata, TODO ordering/priority, and worktree metadata.
   - Regression coverage creates real old-shape SQLite databases, opens them through the production `SessionStore.init()` path, verifies old messages and parts survive, proves new-format sessions can be written after migration, confirms restored `message_part` constraints reject invalid writes, and proves orphaned old parts do not prevent startup.

110. Hardened actor, task, and memory database migrations for existing installs:
   - `ActorStore` now migrates old `actors` tables on startup, backfills runtime defaults, and rebuilds the table when needed so upgraded installs regain the composite primary key and required `NOT NULL` constraints used by fresh installs.
   - `TaskStore` now migrates both `tasks` and `task_events`, including old event tables without an autoincrement id, then rebuilds relaxed legacy tables back to the durable task/event schema before new planning writes continue.
   - `MemoryStore` now migrates old memory rows, restores primary-key and required text constraints, and rebuilds FTS5 external-content indexes with the official `rebuild` command so existing memories remain searchable after upgrades.
   - All three stores now create missing database parent directories themselves and wrap parent-directory creation failures with store-specific diagnostics, so direct store use has the same self-contained startup boundary as registry-managed use.
   - Regression coverage opens real legacy SQLite fixtures for actor, task, and memory stores, verifies reachable old records survive, proves restored constraints reject invalid duplicate/null writes, confirms old and fresh memories are discoverable through FTS after migration, and covers missing/invalid database parent directory startup paths.

111. Hardened legacy conversation and feature-flag state boundaries:
   - `ConversationStore` now treats persisted conversation ids as untrusted local state: ids must be path-safe, must match their JSON file names on load, and in-memory map keys must match conversation ids before save.
   - Conversation loads now use an all-or-nothing in-memory replacement and remember failed loads, so one malformed file cannot leave a half-loaded store that a later `save()` overwrites back to disk.
   - CLI `conversations --delete` now removes the backing JSON file as well as the in-memory record, preventing deleted legacy conversations from reappearing on the next `load()`.
   - `deleteFromDisk()` validates ids before composing paths, closing the same path-traversal class at explicit disk-deletion call sites.
   - Feature flag writes now reject unknown flags, non-boolean values, and invalid bulk-write shapes instead of silently persisting misspelled or malformed runtime state.
   - `ActorStore.close()` and `TaskStore.close()` are now idempotent, matching the hardened memory-store lifecycle behavior and making repeated embedded-runtime shutdown paths safe.
   - Regression coverage proves unsafe/mismatched conversation ids are rejected before save/load, failed conversation loads do not partially mutate state and block later saves, deleted conversation files do not reload, malformed feature flag writes fail explicitly, and repeated actor/task store closes are harmless.

112. Hardened command-history damage preservation:
   - `CommandHistory` now records malformed or invalid history-load failures and refuses ordinary `save()` calls afterward, so damaged local history is not accidentally overwritten by later in-memory state.
   - Missing history files remain compatible, successful loads clear the failure marker, and explicit `clear()` remains the intentional escape hatch for users who want to reset a damaged history file.
   - Regression coverage proves malformed command history fails explicitly, preserves the original file contents, and blocks a later ordinary save after the failed load.

113. Hardened worktree and file-snapshot state path boundaries:
   - `Worktree` now validates managed ids before composing metadata paths, rejects mismatched metadata ids, requires metadata paths to match the managed worktree directory, and constrains worktree file reads/writes to safe relative paths inside the selected worktree.
   - `FileSnapshot` now treats snapshot metadata as untrusted local state: snapshot ids must be path-safe, metadata file names must match ids, metadata directories must match the recorded source file, and backup paths must stay inside the snapshot directory while matching the snapshot id.
   - Regression coverage proves unsafe worktree ids, worktree file path escapes, mismatched worktree metadata, unsafe snapshot ids, forged snapshot backup paths, and mismatched snapshot metadata are rejected before state can be read, written, restored, or diffed through forged paths.

114. Hardened session memory path contracts:
   - `memoryPaths` now validates session and task ids before composing checkpoint, notes, task-directory, or task-progress paths, preserving existing generated ids and dotted task-child ids while rejecting traversal, absolute-path, separator, and empty-segment inputs.
   - `CheckpointManager`, `NotesManager`, and `TaskProgressManager` inherit this path contract at their read/write/clear/update entry points, preventing corrupted runtime ids from writing durable memory outside the configured memory root.
   - `ContextRebuilder` now uses the same path helpers for checkpoint, notes, task progress directories, and task-list session validation, so recovery-time context assembly cannot consume unsafe persisted task-progress directory names or unsafe session ids through a parallel path.
   - Regression coverage proves safe dotted task ids still work while unsafe session/task ids fail in the path helpers, checkpoint/notes/task-progress managers, and context-rebuild paths before any filesystem escape can occur.

115. Hardened agent-memory filename boundaries:
   - Agent memory now validates `agentType` before composing per-agent markdown paths, preserving normal hyphen/dot/underscore names while rejecting traversal, path separators, empty names, and `.`/`..` segments.
   - Agent memory scopes are now validated against the supported `user`, `project`, and `local` scopes before resolving directories, so invalid scope values cannot produce ambiguous paths or undefined path joins.
   - Agent memory listings now filter out unsafe markdown filenames already present on disk, preventing malformed local state from being surfaced as usable agent types.
   - Regression coverage proves normal project-scoped agent memory still reads/writes/deletes atomically, unsafe agent names and invalid scopes fail before path composition, and unsafe filenames are excluded from listings.

116. Hardened extension-definition naming contracts:
   - Added a shared extension-name boundary for product extension surfaces, preserving common alphanumeric, underscore, dash, and dot names while rejecting empty values, whitespace-padded names, path separators, traversal-like aliases, control characters, and oversized identifiers.
   - Plugin registration and plugin manifests now validate plugin names and versions, require manifest names to match their owning plugin directories, and keep plugin entry containment checks intact so a plugin directory cannot register itself under an unrelated runtime identity.
   - Command, agent, Claude-compatible custom-agent, skill, and runtime registry paths now validate names before inserting definitions into maps or exposing them as invocable runtime capabilities, preventing malformed local configuration from becoming durable UI, lookup, or permission state.
   - Custom tool definitions now validate runtime names, inferred file basenames, explicit exported tool names, and multi-export names before they enter provider tool schemas, keeping model-facing tool names inside provider-compatible identifier boundaries.
   - Regression coverage proves safe existing MiMo compatibility paths still load while unsafe plugin names, manifest mismatches, command names, agent names, Claude-compatible agent types, skill names/aliases, and custom tool names fail with explicit diagnostics.

117. Hardened provider-facing tool schema naming boundaries:
   - Tool names are now validated again at every provider-facing schema exit, including `ToolRegistry.toApiFormat()`, the legacy Anthropic `toolsToAPISchema()` adapter, and the OpenAI-compatible and Anthropic-compatible provider stream builders.
   - Provider request builders now validate historical assistant `tool_use` names before replaying them as OpenAI `tool_calls` or Anthropic tool-use history, so damaged persisted conversations cannot send malformed tool identifiers back to providers on the next turn.
   - `ToolRegistry.register()` and `ToolRegistry.alias()` now reject unsafe runtime tool names and aliases before they can become lookup, permission, or UI state.
   - MCP dynamic tool conversion now validates both MCP server names and MCP tool names before composing `mcp__server__tool` provider names, keeping third-party MCP servers inside the same model-facing naming contract.
   - Regression coverage proves unsafe tool names fail before provider fetch/API calls, unsafe historical tool-use names fail before replay, unsafe MCP server/tool names fail before exposure, and safe existing core/MCP/custom tool names remain compatible.

118. Hardened provider tool-use id boundaries:
   - Added a shared `tool_use_id` contract for provider/tool-call identifiers, preserving normal OpenAI/Anthropic ids such as `call_x`, `toolu_x`, dotted ids, and colon-scoped workflow-style ids while rejecting empty, whitespace-padded, path-like, control-character, and oversized values.
   - Legacy Anthropic and multi-provider request builders now validate historical assistant `tool_use.id` and user `tool_result.tool_use_id` fields before replaying conversations, preventing damaged persisted transcripts from sending malformed provider tool-call references.
   - Anthropic-compatible stream adapters now validate provider-emitted `tool_use` ids and names before forwarding `tool_use_start` events into runtime history.
   - OpenAI-compatible stream adapters now validate streamed `tool_calls[].id` and function names before yielding tool-start events or recording final assistant `tool_use` blocks, so malformed provider chunks fail explicitly instead of becoming durable agent state.
   - Regression coverage proves unsafe historical tool-use ids, unsafe tool-result ids, unsafe streamed OpenAI-compatible tool ids, and unsafe streamed OpenAI-compatible tool names all fail before provider replay, tool execution, or transcript persistence.

119. Hardened tool orchestration input boundaries:
   - `runTools()` now treats incoming `tool_use` blocks as untrusted runtime input, requiring the top-level block list to be an array before any batching, permission checks, lookup, or execution begins.
   - Tool orchestration now validates every tool-use id with the shared provider/tool-call id contract and every tool name with the shared provider-facing tool-name contract, closing bypass paths through tests, embedded runtimes, sub-agents, or future callers that invoke the orchestrator directly.
   - Tool input payloads must now be plain objects before permission checks or tool dispatch, matching provider tool-argument semantics and preventing arrays, nulls, strings, or other malformed shapes from reaching tool safety logic.
   - Regression coverage proves malformed tool-use lists, unsafe tool-use ids, unsafe tool names, and non-object inputs fail before tool lookup, permission checks, or execution.

120. Hardened query parser tool-use boundaries:
   - `query()` now validates streamed `tool_use_start` ids with the shared provider/tool-call id contract before recording tool-use state, preventing malformed provider chunks from becoming assistant-message history.
   - `query()` now validates streamed tool names with the shared provider-facing tool-name contract before yielding runtime tool-start events or building assistant `tool_use` blocks.
   - Parsed tool arguments must now be objects before assistant messages are constructed, so arrays, nulls, strings, and other malformed argument shapes fail before `QueryEngine` or `AgentLoop` can append an invalid tool-use turn.
   - Regression coverage proves unsafe streamed ids, unsafe streamed names, and non-object streamed arguments are rejected before assistant message construction.

121. Hardened TUI session export path boundaries:
   - TUI `/export` now resolves explicit output paths from the active workspace and validates them through the shared filesystem safety boundary before writing session JSON.
   - Export targets outside the workspace, including paths that escape through the real-path/symlink safety check, now fail through the existing TUI command-error path instead of writing arbitrary local files.
   - The default export path and normal workspace-contained export paths remain compatible.
   - Regression coverage proves workspace-contained exports still write recoverable session JSON while workspace-external export paths are rejected without creating files.

122. Hardened TUI user-command write durability:
   - TUI `/export` now writes session JSON through the shared `atomicWriteFile()` fsync/rename path instead of direct overwrite, matching the rest of the session export durability model.
   - TUI `/init` now creates `AGENTS.md` through the same atomic write path, so interrupted initialization cannot leave partial project guidance files behind.
   - The TUI command dispatcher now awaits `/init`, preserving the existing async command-error boundary if the atomic write fails.
   - Regression coverage proves both TUI session export and `AGENTS.md` initialization complete without leftover temporary files.

123. Consolidated synchronous atomic-write durability:
   - The shared `src/memory/atomicWrite.mjs` helper now provides `atomicWriteFileSync()`, using the same temp-file, fsync, rename, directory-fsync, and cleanup contract as the existing async writer.
   - Hook settings saves now use the shared synchronous atomic writer, so `.chovy-code/settings.json` updates cannot leave partial hook configuration files after interrupted writes.
   - Agent memory, team config/mailbox, and feature-flag cache persistence now reuse the shared sync writer instead of maintaining duplicate local implementations, reducing durability drift across state surfaces.
   - Regression coverage proves sync atomic replacement leaves no temporary files behind, hook settings save atomically without temp leftovers, and existing agent-memory, feature-flag, team-system, and state-durability behaviors remain compatible.

124. Hardened coordinator transcript initialization failures:
   - `Coordinator._runOne()` now treats worker transcript directory creation and initial transcript writes as part of the worker failure boundary instead of letting filesystem errors escape the batch dispatcher.
   - When transcript initialization fails, the worker actor is marked `failed`, a `coordinator:worker:error` event is published, and the caller receives a failed task notification with the diagnostic instead of leaving the actor stuck in `running` state.
   - The coordinator now avoids invoking `runAgent()` after transcript initialization failure, preventing model work from continuing when durable worker evidence cannot be initialized.
   - Regression coverage proves a blocked transcript root returns a failed worker result, preserves registry state, emits the error event, and does not call the injected agent runner.

125. Hardened REPL session export path boundaries:
   - REPL `/export` now resolves explicit output paths from the active workspace and validates them through the shared filesystem safety boundary before writing markdown exports.
   - Workspace-external export targets are rejected before `atomicWriteFile()` runs, matching the TUI export boundary and preventing interactive REPL commands from writing arbitrary local files.
   - Default exports and normal workspace-contained explicit paths remain compatible and continue using the atomic write path.
   - Regression coverage proves workspace-contained REPL exports succeed without temporary file leftovers while workspace-external export paths are rejected without creating files.

126. Hardened coordinator transcript append diagnostics:
   - Coordinator worker transcript streaming now wraps append I/O failures with an explicit `transcript append failed` diagnostic while preserving ordinary agent/provider runtime errors as their original messages.
   - Mid-stream transcript write failures now persist the worker and actor as `failed`, publish `coordinator:worker:error`, and prevent a later completion event from incorrectly reporting success.
   - Regression coverage proves append failures after transcript initialization are surfaced through the task result, actor registry state, and worker error event.

127. Hardened daemon log startup boundary:
   - `Daemon.start()` now validates the log target before spawning a detached background process, rejecting directory targets and non-appendable files with an explicit `Daemon log file is not appendable` diagnostic.
   - The daemon still creates missing pid/log parent directories and keeps pid writes on the shared atomic path, but it no longer reports a daemon as started when its durable log stream cannot be opened.
   - Regression coverage proves a non-appendable log target fails before `spawnImpl()` is invoked, preventing orphaned background processes with silently lost logs.

128. Hardened SpawnManager transcript observability:
   - `SpawnManager` actor transcripts now record `tool_use_start` and `tool_result` events, matching the coordinator worker transcript surface instead of persisting only text deltas.
   - Actor transcript append failures now go through the same `transcript append failed` diagnostic path for text and tool events, so failed transcript writes cannot be followed by a misleading completed actor state.
   - Regression coverage proves tool-use and tool-result entries are written to actor transcripts and that mid-stream append failures persist the actor and result as `failed`.

129. Hardened ConversationStore disk deletion diagnostics:
   - `ConversationStore.deleteFromDisk()` now preserves its idempotent `false` result for missing files while surfacing non-missing filesystem failures as explicit `Failed to delete conversation file` diagnostics.
   - Wrapped delete errors include the target path, original error code, and `cause`, so REPL/TUI/session cleanup callers can distinguish ordinary already-deleted conversations from permission, directory, or storage failures.
   - Regression coverage proves a blocked conversation JSON path rejects with structured diagnostic details instead of silently returning `false`.

130. Hardened FileSnapshot cleanup diagnostics:
   - Snapshot retention cleanup now treats missing backup files as recoverable damaged state while still removing metadata, but non-missing delete failures surface as explicit `Failed to cleanup snapshot ...` diagnostics.
   - Wrapped cleanup errors include the snapshot id, target path, original error code, and `cause`, so retention-policy failures caused by permissions, directories, or storage faults are no longer silently ignored.
   - Regression coverage proves a blocked old snapshot backup path rejects during retention cleanup with structured diagnostic details instead of leaving cleanup failure invisible.

131. Hardened daemon stop pid cleanup diagnostics:
   - `Daemon.stop()` now preserves missing-pid compatibility while surfacing non-missing pid-file cleanup failures as explicit `Failed to remove pid daemon file` diagnostics.
   - Wrapped stop cleanup errors include the pid-file path, original error code, and `cause`, so callers are no longer told a daemon stopped cleanly while stale or blocked pid state remains on disk.
   - Regression coverage proves a pid file that becomes non-removable during stop rejects with structured diagnostic details instead of returning `{ stopped: true }`.

132. Hardened Worktree automatic cleanup diagnostics:
   - `Worktree._cleanupOldWorktrees()` now continues attempting every expired or excess cleanup candidate, but no longer silently ignores failures from individual `remove()` calls.
   - Automatic cleanup failures are aggregated into a structured error with per-worktree `worktreeId`, `reason`, `path`, original error code, and `cause`, so stale worktrees cannot accumulate invisibly after a create path appears successful.
   - Regression coverage proves cleanup attempts continue after one expired worktree fails and that the final error reports the failed worktree with structured diagnostic details.

133. Hardened Dream/Distill signal collection diagnostics:
   - `DreamManager` no longer treats memory-header or conversation-store collection failures as an empty signal set, preventing a damaged state layer from being reported as a successful no-op consolidation pass.
   - `DreamManager` also preserves missing existing `MEMORY.md` compatibility while surfacing non-missing read failures, so unreadable prior memory is not silently replaced as if the project had no durable history.
   - `DistillManager` now wraps conversation collection failures with explicit `Failed to collect distill conversation signals` diagnostics and supports an injected conversation store for deterministic boundary testing.
   - Regression coverage proves Dream and Distill surface conversation-store failures, Dream surfaces existing-memory read failures, and managers leave status non-running instead of returning misleading empty-input success.

134. Hardened SpawnManager terminal-status persistence diagnostics:
   - `SpawnManager` foreground runs no longer report a sub-agent as completed, failed, or cancelled when the terminal actor status cannot be persisted to `ActorRegistry`.
   - Terminal status persistence failures are wrapped with actor id, session id, target status, original error code, and `cause`, giving callers an explicit `statusPersistenceError` result instead of leaving registry state silently stale.
   - Regression coverage proves a run that produces output but loses the final `completed` status write returns `failed` with a `Failed to persist actor ... status "completed"` diagnostic.

135. Hardened Compose artifact recovery diagnostics:
   - `ComposeRun.loadArtifact()` now preserves missing-artifact compatibility by returning `null` for `ENOENT`, but no longer hides non-missing artifact read failures behind the same `null` value.
   - Existing but unreadable artifact paths now throw `Failed to read compose artifact ...` with the artifact path, original error code, and `cause`, so recovery surfaces can distinguish absent runs from damaged persisted artifacts.
   - Regression coverage proves missing Compose artifacts still return `null` while a blocked `spec.md` artifact path rejects with structured diagnostic details.

136. Hardened CLAUDE.md context and REPL init path diagnostics:
   - `readClaudeMd()` now preserves missing-file compatibility for absent root or nested `CLAUDE.md` files, but surfaces non-missing read failures with an explicit `Failed to read CLAUDE.md context ...` diagnostic and original `cause`.
   - REPL `/init` now inspects `CLAUDE.md` with `stat()` before writing, rejects existing non-file paths, and no longer treats permission/path inspection failures as if the prompt file were simply missing.
   - Regression coverage proves missing prompt files still produce empty context, readable root/nested prompt files are included, directory-backed `CLAUDE.md` paths reject with path diagnostics, and `/init` creates missing files atomically without temp leftovers.

137. Hardened SpawnManager turn-start persistence diagnostics:
   - `SpawnManager` foreground runs now treat the actor turn-start write as a required persistence boundary instead of silently continuing when `ActorRegistry.updateTurn()` fails.
   - Turn-start persistence failures are wrapped with actor id, session id, original error code, and `cause`, then persisted as a failed actor state before any sub-agent runner is invoked.
   - Regression coverage proves a turn-start persistence failure returns a failed result with `turnPersistenceError`, records the actor as failed, and does not call the injected sub-agent runner.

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
- `node scripts/provider-smoke.mjs --live --model minimax/MiniMax-M2.7 --attempts 5` passes with the configured `MINIMAX_API_KEY`, proving the MiniMax OpenAI-compatible endpoint, official MiniMax 2.7 model id, streaming adapter, and think-tag filtering work end-to-end.
- `node scripts/provider-smoke.mjs --live --attempts 5` passes without an explicit `--model`, proving the project `mimocode.json` default now routes automatic live smoke to `minimax/MiniMax-M2.7` instead of whichever provider key appears first.
- `node scripts/provider-smoke.mjs --matrix --attempts 5` currently proves MiniMax in matrix mode but fails overall because the configured MiMo Anthropic-compatible key returns `429 quota exhausted`; Anthropic, DeepSeek, GLM, and Kimi are skipped without keys in non-strict mode. This is external provider/account readiness evidence, not a local regression.
- `node scripts/provider-smoke.mjs --matrix --strict --attempts 5` currently remains a market-release gate for the full advertised provider matrix: MiniMax passes, MiMo Anthropic-compatible still returns `429 quota exhausted` across 5 attempts, and Anthropic, DeepSeek, GLM, and Kimi still require valid release keys.
- The OpenAI-compatible `mimo/mimo-v2.5-pro` live smoke is not validated: one run returned extra text after `OK`, and a later event-level check produced only `message_complete` without `text_delta`. Treat that endpoint as requiring provider/adapter follow-up before advertising it as release-supported.
- Provider resolution tests prove default MiMo routing now chooses the validated `mimo_anthropic` endpoint while preserving explicit `mimo/...` access to the OpenAI-compatible endpoint.
- `scripts/install-smoke.mjs` confirms installed package bins are runnable from a tarball install.
- `node --test src\query\QueryEngine.test.mjs src\memory\__tests__\sharedManager.test.mjs` reports 9 passing tests across 2 suites, proving the new goal-judge error event and shared memory lifecycle coverage.
- `node --test src\setup\envCheck.test.mjs src\git\syncGit.test.mjs` reports 6 passing tests across 2 suites, proving argv-safe Git metadata collection and startup Git diagnostic coverage.
- The current suite reports 1030 tests passing and 2 Windows-specific skipped tests across 165 suites, 0 failing after the permission alias, state-durability, Compose atomic-write, Compose artifact-recovery diagnostics, CLAUDE.md context and REPL init path diagnostics, PPT atomic-output, SpawnManager transcript-failure, SpawnManager tool transcript observability, SpawnManager terminal-status persistence diagnostics, SpawnManager turn-start persistence diagnostics, coordinator transcript-initialization failure, coordinator transcript-append failure, daemon log startup-boundary, daemon stop pid-cleanup diagnostics, ConversationStore disk-delete diagnostics, FileSnapshot cleanup diagnostics, Dream/Distill signal-collection diagnostics, malformed OpenAI-compatible tool-argument, provider-facing tool schema naming, provider tool-use id naming, tool orchestration input-boundary, query parser tool-use boundary, TUI export path-boundary, REPL export path-boundary, TUI command atomic-write durability, shared synchronous atomic-write durability, remote MCP transport-boundary, MCP compatibility-loader, runtime MCP manager config diagnostics, legacy project-config, team mailbox/config, Worktree metadata/path-boundary, Worktree automatic cleanup diagnostics, FileSnapshot metadata/backup/path-boundary, session-memory path-boundary, agent-memory filename-boundary, extension-definition naming, config file-reference and environment-reference diagnostics, database migration runner diagnostics, selective memory recall diagnostics, QueryEngine context-load observability, QueryEngine goal-judge observability, shared memory manager lifecycle, startup Git metadata diagnostics, persisted-state damage, session-import, full session export/import recovery, session database startup migration and constraint restoration, actor/task/memory database migration and startup-boundary restoration, share file integrity, memory-file I/O boundary, SessionStore JSON-column, ActorStore tool-metadata, ConversationStore load/id/delete/atomicity diagnostics, feature-flag write-contract diagnostics, agent-memory I/O, SQLiteStorage diagnostic, skill-loading diagnostic, plugin-loading diagnostic, project-detection diagnostic, Claude-compatible custom-agent loading diagnostic, MiniMax think-tag filtering, provider-smoke config-model precedence, hook configuration/snapshot diagnostic, startup file watcher diagnostic, general FileWatcher runtime, formatter/LSP executable-probe, LSPClient lifecycle/protocol, command/agent loader diagnostic, rules/custom-instruction loader diagnostic, Config/TODO tool durability, context recovery diagnostic, long-session turn-boundary, atomic session-fork, TUI branch persistence ordering, TUI save persistence ordering, TUI async command-error rendering, and custom tool loading diagnostic regressions.
- New tests cover provider-level multi-tool streaming, query-level aggregation, QueryEngine and AgentLoop parity, orchestration abort handling, tool orchestration input validation, query parser rejection of malformed streamed tool-use ids/names/arguments before assistant message construction, TUI export workspace path enforcement, REPL export workspace path enforcement, REPL init path diagnostics, CLAUDE.md context loading diagnostics, TUI command atomic writes without temp leftovers, shared synchronous atomic writes without temp leftovers, hook settings atomic saves without temp leftovers, coordinator transcript initialization failures without running workers, coordinator transcript append failures with persisted worker failure state, SpawnManager tool transcript persistence and append-failure state, SpawnManager terminal-status persistence diagnostics, SpawnManager turn-start persistence diagnostics, Compose artifact recovery diagnostics, daemon log appendability failures before spawning, daemon pid-cleanup failure diagnostics during stop, ConversationStore non-missing disk-delete failure diagnostics, FileSnapshot retention cleanup failure diagnostics, Worktree automatic cleanup failure diagnostics, Dream/Distill conversation signal collection diagnostics, Dream existing-memory read diagnostics, and BashTool shell/abort behavior.
- BashTool tests cover command-boundary read-only/concurrency classification, shell resolution, startup failure handling, timeout behavior, abort-before-start behavior, output-limit termination, shell metadata, and exit-code metadata.
- Provider retry and schema-boundary tests cover controlled pre-output stream creation retry, disabled SDK-internal retry policy, 401 no-retry behavior, OpenAI-compatible abort signal propagation, Retry-After delay parsing, cancellable retry waits, unsafe OpenAI-compatible and Anthropic-compatible tool schema names before provider requests, unsafe historical tool-use names before provider replay, unsafe historical tool-use ids and tool-result ids before replay, and unsafe streamed OpenAI-compatible tool ids/names before recording tool calls.
- FileRead tests cover streaming bounded reads, product limit clamping, binary-file rejection, parent-signal cancellation, scan-budget truncation, and long-line output shortening.
- Grep/Glob tests cover shell-looking grep patterns that must not execute as commands, workspace-contained search roots, max-result clamping, bounded returned file lists, and truncation metadata.
- Grep tests also cover restricted process-spawn environments by requiring fallback to bounded JavaScript search when `rg`/`grep` cannot start.
- FileEdit/FileWrite tests cover internal path-safety rejection, atomic write metadata, binary edit rejection, oversized edit/write rejection, and unchanged dangerous targets.
- Git diff tests cover shell-looking pathspecs passed as argv data and workspace-escape rejection before spawning git.
- Git API tests cover shell-looking commit arguments passed as argv data and non-string argument rejection before spawning git.
- Synchronous git tests cover shell-looking commit arguments, non-string argv rejection, and system prompt/environment metadata collection through argv-safe git.
- Formatter execution tests cover unsafe Windows shell fallback rejection, missing executable probe rejection, and fallback preservation for ordinary spaced paths.
- CommandTemplate tests cover read-only shell output injection, default blocking of unknown/write-like commands, unsafe compound command blocking, command-count limits, and command-length limits.
- Shell tests cover safe executable lookup, argv-based synchronous shell startup, output truncation, and process tracking cleanup.
- MCP tests cover local command/env boundary validation, oversized request rejection, stdout-buffer overflow handling, pending-request cleanup, explicit remote-transport rejection, unsafe MCP server/tool names before provider-facing conversion, and compatibility with MiMo MCP config normalization.
- Hook and watcher tests cover command hook input bounds, command output truncation, HTTP hook input bounds, HTTP response truncation, non-string header tolerance, environment header interpolation, hook config parse diagnostics, hook settings save-preservation, hook snapshot parse diagnostics, startup warning propagation, startup watcher start diagnostics, startup watcher callback isolation, startup watcher status diagnostics, general FileWatcher initial scans, add/change/unlink events, watch-start diagnostics, runtime error diagnostics, optional error listeners, and singleton reset cleanup.
- ProactiveAgent tests cover resolved-shell background execution, child-process cancellation, output-limit truncation, timeout handling, and invalid command rejection.
- TUI ShellExecutor tests cover resolved-shell execution, output-limit truncation, timeout handling, interrupt handling, invalid command rejection, and user-visible truncation formatting.
- Executable detection tests cover shell-looking formatter/LSP executable names, missing formatter/LSP binary rejection, argv-safe Git executable discovery, and swarm backend detection behavior.
- NotebookEdit tests cover internal path-safety rejection, `.ipynb` extension enforcement, atomic write metadata, invalid/dangerous target rejection, oversized notebook rejection, and oversized source rejection.
- WebFetch/WebSearch tests cover HTTP(S)-only URL validation, localhost/private host rejection, DNS private-address rejection, redirect target validation, response byte limits, credential stripping, ordinary hostname prefix handling, query/result limits, DuckDuckGo `uddg` decoding, unsafe result URL filtering, and abort handling.
- LSP tests cover standard protocol framing, byte-length parsing for multibyte diagnostics, split frame parsing, argv-based diagnostics for shell-looking filenames, JavaScript syntax error reporting, workspace escape rejection, parent-signal abort handling, process startup diagnostics, pending-request rejection on unexpected exit, explicit disconnect cleanup, and extended-tool compatibility delegation.
- Permission tests cover external directory prefix collisions, realpath/symlink escape rejection, default external FileRead confirmation, explicit external-read allow rules, Bash deny/ask/allow precedence, config allow not bypassing structural shell confirmation gates, read-only command token-boundary matching, command substitution, process substitution, unsafe environment assignments, single-ampersand chains, append/tee writes, and tool safety override behavior.
- Event contract tests cover QueryEngine, query-forwarded events, tool orchestration events, CLI JSONL wrapper events, representative valid samples, and missing-field rejection.
- Context stress tests cover large transcript compaction, tool-result truncation, and budgeted context rebuilding under pressure.
- Checkpoint tests cover token-pressure auto-checkpointing, pre-compaction/forced checkpoint triggers, bounded checkpoint markdown, critical-field preservation, and UTF-8-safe truncation.
- Persisted-memory soak tests cover SQLite-backed large project/global memory reload, category-aware context retention, and legacy markdown path containment under the target project.
- Durable-write tests cover atomic replacement, fsync-backed file replacement, checkpoint/memory markdown persistence, and repeated manager-level overwrites.
- Sub-agent cancellation tests cover signal propagation from coordinator tooling to workers, cancelled actor persistence, completed/failed terminal status semantics, orphan recovery failure marking, stable workflow run IDs, and background manager cleanup.
- Dream/Distill tests cover successful no-op behavior for genuinely empty inputs, failure instead of fake completion when inputs exist without a configured LLM, invalid JSON rejection, conversation signal collection diagnostics, Dream existing-memory read diagnostics, and tool-level `isError` propagation.
- Generated asset tests cover atomic `MEMORY.md`, `SKILL.md`, and `TODO.md` writes with no temporary files left after successful writes.
- State durability tests cover atomic credentials, conversation store atomic writes, missing conversation directories, malformed conversation JSON, invalid conversation shapes, unsafe/mismatched conversation ids, atomic conversation load failure behavior, deleted conversation disk-file removal, non-missing conversation disk-delete failure diagnostics, FileSnapshot retention cleanup failure diagnostics, command-history damage preservation, JSON storage, SQLite storage diagnostics, TUI config, default rules writes, explicit Worktree metadata corruption, automatic cleanup diagnostics, and path-boundary failures, explicit FileSnapshot metadata/backup corruption and path-boundary failures, session-memory checkpoint/notes/task-progress path-boundary failures, agent-memory name/scope/listing path-boundary failures, share checksum/integrity failures, unsafe share ID rejection, malformed share JSON, invalid nested share message/part shapes, share import restoration, explicit memory/notes/checkpoint/task-progress I/O failures, and explicit agent-memory file/listing I/O failures without losing missing-file compatibility, including isolated state directories for test and embedded runtimes.
- Compatibility and loader tests cover `.mimocode` command/agent/skill precedence, missing command/agent directories, existing command/agent path diagnostics, malformed command/agent source diagnostics, unsafe command/agent/skill naming diagnostics, malformed `SKILL.md` files, and invalid skill source paths while preserving compatibility for skill folders without `SKILL.md`.
- Plugin tests cover local plugin hook execution, project plugin loading from configured `cwd`, malformed manifest diagnostics, unsafe runtime plugin names, manifest-name mismatch rejection, missing entry diagnostics, and rejection of manifest entry paths that escape the plugin directory.
- Project tests cover Node project metadata detection, malformed and invalid-shape `package.json` failures, explicit project traversal failure diagnostics, and legacy project config compatibility/error handling.
- Session tests cover SessionStore JSON-column corruption diagnostics for sessions, messages, message parts, file history, and worktrees, structured file-history/worktree metadata returns, preservation of existing message `error`/`metadata` JSON during usage-only updates, production startup migration of old local session database schemas, atomic fork rollback, fork lineage/message metadata preservation, complete session export/import recovery, side-table message-id remapping, and malformed side-table import rejection.
- ActorStore tests cover structured actor tool metadata round-tripping, corrupt `actors.tools` diagnostics that include actor id, session id, and database path, production startup migration of old actor tables back to the composite-key constrained schema, direct-store database directory startup diagnostics, and repeated close idempotency.
- TaskStore tests cover task/event CRUD plus production startup migration of old task/event tables, including legacy event rows without an autoincrement id, restored task/event constraints, duplicate-key rejection, post-migration child-task event writes, direct-store database directory startup diagnostics, and repeated close idempotency.
- MemoryStore tests cover CRUD, category/project/global search, access tracking, FTS5 indexing, FTS rebuild reconciliation, production startup migration of old memory tables, restored memory constraints, old/fresh memory discoverability through FTS after migration, and direct-store database directory startup diagnostics.
- Team system tests cover isolated team state directories, atomic team/mailbox writes, malformed mailbox preservation, and path traversal rejection for team and mailbox names.
- Orchestration durability tests cover atomic actor/coordinator transcript initialization, daemon pid writes, successful Compose artifact writes without leftover temporary files, and explicit Compose artifact recovery diagnostics.
- PPT output durability is covered by the shared temp-writer regression and a `chovy-ppt` smoke run that creates a real `.pptx` in a temporary directory without leftover temp files.
- CLI tests cover explicit command-line model/mode precedence over config defaults and JSONL preflight error stability.
- ConfigLoader tests cover successful relative `{file:...}` secret resolution and explicit failure when referenced config files are missing or unreadable.
- Actor tests cover long-running `SpawnManager` cancellation, signal abort delivery, safe background cleanup, no-provider failure reporting, and transcript initialization failure reporting.
- TUI runtime and layout tests cover terminal abort/context/max-turn handling plus full-screen abort/error failure rendering, so interrupted or failed turns are not shown as successful completions.
- REPL runtime rendering tests cover terminal engine status, compaction failure warnings, goal-continuation notices, and cancelled worker status output.
- Long-session turn-boundary tests cover complete tool-using turn deletion, recent-turn compaction without orphaned tool results, compact summaries kept out of mutable runtime history, SessionRuntimeBridge synthetic-summary de-duplication, REPL/TUI editable-history parity, REPL history-edit persistence, REPL real-session branching, TUI branch persistence ordering, TUI save persistence ordering, TUI export path-boundary rejection, TUI command atomic-write durability, and TUI async command-error rendering.
- SSH, Voice, Daemon, and Clipboard tests cover argv-safe process boundaries, local validation, timeout/output limits, daemon pid lifecycle, and clipboard candidate fallback.
- Tool registry and custom tool tests cover unsafe runtime tool names and aliases, unsafe explicit API tool-list conversion, runtime custom tool-name validation, module-export tool-name validation, missing source compatibility, malformed module diagnostics, invalid handler diagnostics, structured output preservation, and input validation.
- Package validation reports 302 product-facing files only, required release files present, and no forbidden paths, test files, test directories, or internal external-audit artifacts.

## Next Deep Refactor Plan

1. Rerun the requested 10 external model audits with a valid DeepSeek key, or with an explicitly approved available provider.
2. Restore MiMo Anthropic-compatible quota, provide valid Anthropic, DeepSeek, GLM, and Kimi release-provider keys, and rerun `node scripts/provider-smoke.mjs --matrix --strict --attempts 5`; current live evidence covers MiniMax 2.7, while MiMo is blocked by `429 quota exhausted`. Resolve the OpenAI-compatible MiMo endpoint before listing it as validated.
3. Normalize garbled legacy Chinese comments in touched modules only when editing those modules for behavior, avoiding broad noisy churn.

## Current Product Readiness Assessment

This pass materially improves runtime reliability, protocol correctness, cancellation, provider retry determinism, cross-platform shell execution, Bash output resource safety, Bash permission precedence safety, generic shell execution safety, MCP local process safety, hook executor resource safety, hook configuration diagnostics, startup file watcher diagnostics, general FileWatcher runtime reliability and diagnostics, formatter/LSP executable detection reliability, LSPClient protocol and process lifecycle reliability, command/agent loader diagnostics, proactive background task process safety, TUI shell command process safety, synchronous executable-detection safety, SSH/voice/daemon auxiliary process safety, permission boundary safety, FileRead resource safety, Grep/Glob search safety and fallback behavior, FileEdit/FileWrite/NotebookEdit write safety, WebFetch/WebSearch network safety, LSP command safety, REPL/TUI diff command safety, Git API command safety, synchronous git metadata safety, formatter fallback safety, command-template shell injection safety, checkpoint pressure/size safety, packaging hygiene, npm publication metadata, runtime version consistency, dependency security, provider smoke coverage, public event contracts, context stress coverage, persisted memory behavior, durable markdown/state writes, persisted-state damage handling, memory-file I/O diagnostics, SessionStore corruption diagnostics, ActorStore corruption diagnostics, ConversationStore load diagnostics, agent-memory I/O diagnostics, SQLiteStorage diagnostics, skill-loading diagnostics, plugin-loading diagnostics, project-detection diagnostics, session import atomicity, share file integrity, sub-agent cancellation propagation, CLI precedence, actor/workflow terminal-state correctness, background actor cleanup, TUI terminal-state correctness, full-screen TUI failure rendering, REPL runtime observability, and verification. The project is substantially closer to product readiness, with automated release gates now covering tests, audit, offline provider smoke, install smoke, package metadata, package contents, exclusion of test sources, and exclusion of internal audit artifacts. Remaining maturity work is a valid external model audit rerun and opt-in live provider validation across the advertised provider matrix.
