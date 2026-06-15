# Chovy Code Core Execution Audit - 2026-06-15

## Scope

This audit slice focuses on the model execution path after the TUI hardening pass:

- `src/query/QueryEngine.mjs`
- `src/services/tool-orchestration.mjs`
- `src/proxy/proxyStream.mjs`
- `src/compact/*`
- cross-checks against `D:/Desktop/cc-haha-main`

The goal is not to relabel the project as fully commercial-ready in one pass. It records concrete gaps, shipped fixes, tests, and remaining production hardening work.

## cc-haha Reference Finding

`cc-haha` protects the next model request from aggregate tool-result blowups:

- `src/constants/toolLimits.ts` defines `MAX_TOOL_RESULTS_PER_MESSAGE_CHARS = 200_000`.
- `src/query.ts` applies the aggregate budget before microcompact.
- `src/utils/toolResultStorage.ts` tracks stable replacement decisions so repeated queries and resumes preserve prompt-cache stability.

This protects the case where many parallel tools each return an individually acceptable result, but together produce hundreds of thousands of characters in one turn.

## Chovy Finding

Before this pass, Chovy had:

- read-only tool concurrency bounds in `runTools()`;
- per-tool output normalization;
- post-hoc partial compaction in `QueryEngine`;
- some tool-local output limits.

It did not have a hard aggregate budget for all tool results produced by one tool execution phase. A model could request many read-only tools, each returning a large result, and the combined results would enter the transcript before higher-level compaction reacted.

## Implemented Changes

### 1. Aggregate Tool-Result Batch Budget

`src/services/tool-orchestration.mjs` now applies an aggregate tool-result budget across the full `runTools()` phase:

- default budget: `200_000` characters, matching the cc-haha aggregate limit;
- max accepted budget: `2_000_000` characters;
- overrides:
  - `context.maxToolResultBatchChars`;
  - `context.runtimeConfig.tools.maxToolResultBatchChars`;
  - `CHOVY_MAX_TOOL_RESULT_BATCH_CHARS`;
- preserves every `tool_use_id` by always emitting a `tool_result` block;
- truncates or omits over-budget content with an explicit diagnostic marker;
- attaches metadata:
  - `truncatedByBatchBudget`;
  - `originalChars`;
  - `resultChars`;
  - `batchBudgetChars`.

The budget is shared across concurrent read-only tools and serial write tools, so a mixed tool batch cannot bypass the cap by execution shape.

### 2. File-Backed Large Tool-Result Persistence

`src/services/tool-result-storage.mjs` now persists oversized string tool results before the aggregate budget is applied:

- default persist threshold: `50_000` characters, matching cc-haha's system-wide per-result cap;
- default model-facing preview: `4_000` characters;
- output path: `.chovy/memory/sessions/<sessionId>/tool-results/<tool>-<hash>.txt`;
- Windows-safe path generation for unsafe session IDs and `tool_use_id` values, with short hashes for unsafe path segment collision resistance;
- `manifest.json` records stable replacement decisions keyed by `toolUseId + contentHash`;
- repeated identical tool results reuse the first replacement string even if preview settings change later;
- overrides:
  - `context.maxToolResultPersistChars`;
  - `context.toolResultPreviewChars`;
  - `context.persistLargeToolResults`;
  - `context.runtimeConfig.tools.*`;
  - `CHOVY_MAX_TOOL_RESULT_PERSIST_CHARS`;
  - `CHOVY_TOOL_RESULT_PREVIEW_CHARS`;
  - `CHOVY_PERSIST_LARGE_TOOL_RESULTS=0`;
- best-effort failure behavior: if persistence fails, the original tool result stays in memory and the aggregate budget still protects the next model turn.

Persisted results keep full content available to the user and model via a readable project-local path while the transcript receives only a bounded preview.

### 3. Session Lifecycle for Persisted Tool Results

Persisted tool-result artifacts are now part of the session lifecycle:

- `forkSession()` copies `.chovy/memory/sessions/<source>/tool-results/` into the forked session and rewrites tool-result message references plus manifest paths to the new session ID;
- `deleteSession()` removes the session-scoped `tool-results/` directory after deleting the database session;
- `exportSession()` includes a `toolResults` payload containing the flat artifact files needed to restore large results;
- `importSession()` validates, rewrites, and restores those artifact files under the new imported session ID;
- import/fork failure paths clean up the newly-created session/artifact directory instead of returning a half-restored session.

This closes the most direct reliability gap introduced by file-backed persistence: session-level operations now keep transcript references and artifact files in sync.

### 4. TUI Visibility for Managed Tool Output

`src/tui/runtime/TUIRuntime.mjs` now recognizes persisted and batch-budgeted tool results before falling back to raw compact rendering:

- persisted results render as a short managed-output summary with the full-content path, original size, and bounded preview;
- batch-budget truncation/omission renders explicit budget and original-size information;
- detection uses result metadata first and falls back to legacy text markers, so old saved transcripts still render clearly;
- the same summary feeds both the visible tool message and compact tool activity state.

This makes the performance protection visible to users without forcing them to parse internal diagnostic markers.

### 5. Provider-Wire Compatibility for Managed Tool Results

The provider/proxy tests now pin the final wire shapes for managed tool results:

- Anthropic-to-OpenAI transforms preserve persisted-result and batch-budget marker text when converting `tool_result` blocks to OpenAI `role: "tool"` messages;
- Anthropic-compatible provider requests preserve native `tool_result` blocks with full-content paths and truncation diagnostics intact;
- OpenAI-compatible provider requests preserve the same content after conversion to `tool_call_id`-scoped tool messages.

This protects the handoff between Chovy's internal transcript shape and the provider SDKs after file-backed persistence or aggregate truncation has already shaped the tool output.

### 6. Orphan Tool-Result Artifact Retention

`src/services/tool-result-storage.mjs` and `src/session/SessionManager.mjs` now include a conservative cleanup path for session-scoped tool-result artifacts:

- cleanup scans `.chovy/memory/sessions/*/tool-results/`;
- active sessions are protected by a whitelist from the current `SessionStore`, including archived sessions;
- only orphaned tool-result directories older than the grace period are removed;
- default orphan grace period: `7` days;
- default max cleanup count per pass: `1_000` directories;
- overrides:
  - `SessionManager({ toolResultRetention })`;
  - `cleanupToolResultArtifacts(options)`;
  - `CHOVY_TOOL_RESULT_CLEANUP=0`;
  - `CHOVY_TOOL_RESULT_ORPHAN_GRACE_DAYS`;
  - `CHOVY_TOOL_RESULT_CLEANUP_MAX_DIRS`.

This bounds stale artifact growth without deleting files that still belong to recoverable sessions.

## Test Coverage Added

`src/services/tool-orchestration.test.mjs` now covers:

- aggregate read-only tool result truncation while preserving all result IDs and result order;
- 100 parallel read-only tool calls returning near-budget outputs, preserving result order and bounding concurrency while replacing over-budget outputs;
- aggregate budget application across serial write tools.
- large tool-result persistence with bounded preview replacement and safe file paths;
- manifest-backed replacement reuse for repeated identical tool results;
- explicit persistence disable path falling back to the aggregate batch budget.

`src/session/session.test.mjs` now covers:

- forked sessions copying tool-result artifacts and rewriting all model-facing paths;
- deleted sessions removing their tool-result artifact directory;
- exported/imported sessions restoring artifact files and rewritten manifest/message references.
- stale orphan tool-result artifact cleanup while preserving active sessions;
- grace-period preservation for fresh orphan tool-result artifacts.

`src/tui/__tests__/u2-u4-render.test.mjs` now covers:

- persisted tool results rendering as managed summaries;
- batch-budget truncation metadata rendering through the compact fallback path.

`src/proxy/__tests__/transforms.test.mjs` and `src/services/providers.test.mjs` now cover:

- Anthropic-to-OpenAI transform preservation for managed `tool_result` marker text;
- Anthropic-compatible provider request bodies preserving persisted-result paths and batch-budget truncation markers;
- OpenAI-compatible provider request bodies preserving the same managed `tool_result` content after conversion to `role: "tool"` messages.

`src/watcher/FileWatcher.test.mjs` now avoids fixed sleeps for rename-event assertions and waits on the observed condition instead. This closes a full-suite timing flake found during release verification.

Targeted verification:

```text
D:\Apps\node\node.exe --test src\services\tool-orchestration.test.mjs
tests 14, pass 14, fail 0

D:\Apps\node\node.exe --test src\session\session.test.mjs src\services\tool-orchestration.test.mjs
tests 62, pass 62, fail 0

D:\Apps\node\node.exe --test src\tui\__tests__\u2-u4-render.test.mjs
tests 17, pass 17, fail 0

D:\Apps\node\node.exe --test src\proxy\__tests__\transforms.test.mjs src\services\providers.test.mjs
tests 47, pass 47, fail 0

D:\Apps\node\node.exe --test src\services\tool-orchestration.test.mjs src\session\session.test.mjs src\tui\__tests__\u2-u4-render.test.mjs src\proxy\__tests__\transforms.test.mjs src\services\providers.test.mjs src\watcher\FileWatcher.test.mjs
tests 133, pass 133, fail 0

D:\Apps\node\node.exe --test src\watcher\FileWatcher.test.mjs
tests 7, pass 7, fail 0
```

Broader verification after this pass:

```text
D:\Apps\node\npm.cmd test
tests 1488, pass 1480, skipped 8, fail 0

D:\Apps\node\npm.cmd run verify
[verify] all checks passed
[verify] audit found 0 vulnerabilities
[verify] pack contains 328 files and no forbidden paths
```

## Remaining Production Hardening

This execution slice is closed for the concrete tool-result bloat/lifecycle/provider-wire risks it targeted. The broader commercial-readiness goal remains active. The next high-value audit slices are:

1. Provider failover and retry behavior under live-compatible fault injection.
2. End-to-end performance benchmarks for large repositories, high tool fan-out, and long TUI sessions.
3. Permission/sandbox UX hardening for destructive tools and multi-agent write coordination.

## Status

Core reliability improved, but the broader commercial-readiness goal remains active. This pass closes one concrete context-bloat risk in the execution engine, the lifecycle gap created by file-backed persistence, the user-visible rendering gap for managed tool output, high-concurrency regression coverage for aggregate tool-result pressure, provider-wire compatibility checks for managed tool-result content, and conservative orphan artifact retention. The next hardening layer moves outside this execution slice into failover, benchmark, and permission UX work.
