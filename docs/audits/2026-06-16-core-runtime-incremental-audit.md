# Chovy Code Core Runtime Incremental Audit - 2026-06-16

## Scope

This is an incremental framework audit toward the active commercial-readiness goal:

- primary repo: `D:/Desktop/chovy-code`
- local references: `D:/Desktop/cc-haha-main`, `D:/Desktop/MiMo-Code-main`
- runtime focus: `src/query/query.mjs`, `src/services/tool-orchestration.mjs`, provider streaming, and release evidence

The previous hardening reports already cover TUI-only product packaging, aggregate tool-result budgeting, large result persistence, session artifact lifecycle, provider wire compatibility, and release verification. This pass targets additional core-loop risks found while comparing Chovy against the reference projects' production posture.

## Reference Takeaways

### cc-haha

`cc-haha` puts strong emphasis on a repeatable quality gate:

- separate PR, baseline, and release modes;
- lane-level logs and reports;
- live provider and desktop smoke lanes;
- coverage/quarantine checks;
- release mode treats skipped live lanes as failures.

For Chovy, the closest current equivalent is `npm run verify`, which is useful but more monolithic. The commercial roadmap should keep evolving it toward explicit lane/report semantics.

### MiMo-Code

`MiMo-Code` is much broader in product surface:

- CLI, TUI attach/thread commands, server, web, console, SDK, plugin system, persistent database migrations;
- extensive provider, permission, session, tool, storage, plugin, and TUI tests;
- process metadata, structured logging, fatal error handling, and one-time migrations at startup.

For Chovy, the immediate priority is not copying the monorepo shape. The higher-value lesson is to keep runtime contracts bounded: provider calls, tool execution, sessions, and migrations must never hang silently or corrupt conversation state.

## New Findings

### R1: Streamed assistant history could drop earlier text blocks

`src/query/query.mjs` previously used one mutable `currentText` string and reset it on every `text_start`. Providers can emit more than one text content block in a single assistant message. The UI would still receive all `text_delta` events, but the assistant message written to history could keep only the final text block. This weakens multi-turn reliability because the next model call sees a truncated assistant answer.

Impact:

- incorrect conversation memory;
- missing implementation rationale in later turns;
- harder debugging because the live stream looked correct while persisted state was incomplete.

### R2: Generic tool calls had no universal timeout boundary

Individual tools such as `Bash`, `WebFetch`, `WebSearch`, and `LSP` have local timeout or abort behavior, but `runTools()` did not enforce a framework-level timeout for every tool call. A custom, future, or buggy tool returning a never-settling promise could block the entire agent loop.

Impact:

- stuck TUI sessions;
- stalled sub-agents and coordinators;
- no structured tool result explaining the failure;
- user must interrupt the whole run instead of recovering per tool.

### R3: Commercial gate still lacked an explicit core-runtime stress lane

`npm run verify` remains valuable and should continue to be the default offline gate. It does not yet express all commercial release evidence as separate, inspectable lanes:

- long-duration context compaction and memory growth soak;
- SQLite memory growth/cleanup soak;
- live provider failover matrix;
- TUI/desktop smoke in a real terminal/browser harness.

This pass adds a deterministic offline `runtime-smoke` lane for the highest-risk core-loop combinations and an integrated long-session QueryEngine regression that exercises tool use, micro/snip compaction, checkpointing, and final-answer retention. The remaining live and long-duration lanes still block any final "directly market-ready" claim.

### R4: A non-primary in-process agent backend defaulted to bypass permissions

The main TUI, Agent, Coordinator, Actor, Workflow, and Compose paths pass or derive permission contexts explicitly. During the permission/sandbox audit, `src/coordinator/swarmRunner.mjs` still had a standalone `InProcessBackend.spawn()` path that created a new `PermissionContext(config.permissionMode || 'bypassPermissions')`.

Impact:

- callers that omitted `permissionMode` got a permissive backend agent by default;
- the created permission context was not bound to the spawned engine's `cwd`;
- this contradicted the commercial safety posture documented elsewhere: sub-agents should inherit or conservatively derive permissions, not silently start in bypass mode.

## Implemented Changes

### 1. Preserve all streamed text blocks in assistant history

Changed `src/query/query.mjs` to accumulate text deltas in `textParts` and construct the final assistant text from the full delta stream. If no text deltas were streamed, it still falls back to `textFromFinalMessage(finalMessage)`.

Added coverage in `src/query/query.test.mjs` with a mock Anthropic SSE response containing two separate text content blocks.

### 2. Add framework-level tool execution timeout

Changed `src/services/tool-orchestration.mjs`:

- default per-tool timeout: `600000ms` (10 minutes);
- hard cap: `3600000ms` (60 minutes);
- disable with `0` or `false`;
- override order:
  - `context.toolTimeoutMs`;
  - `context.runtimeConfig.tools.toolTimeoutMs`;
  - `CHOVY_TOOL_TIMEOUT_MS`;
- each tool call receives a derived abortable `signal`;
- timeout returns a normal `tool_result` with `is_error: true` and metadata:
  - `timedOut`;
  - `timeoutMs`;
  - `toolName`.

Added coverage in `src/services/tool-orchestration.test.mjs` proving a never-settling tool times out and its per-tool signal is aborted.

### 3. Strengthen provider failover fault-injection coverage

Added coverage in `src/proxy/__tests__/proxyStream.test.mjs` for the two highest-risk proxy boundaries:

- a transient primary provider failure before any streamed output fails over to a configured backup provider and emits `proxy:failover`;
- an error after the first streamed output does not fail over, preventing two providers from being spliced into one partial assistant response.

### 4. Add a deterministic core runtime smoke gate

Added `scripts/runtime-smoke.mjs` and wired it into both `npm run smoke:runtime` and `npm run verify`.

The new lane runs without real provider keys and checks:

- high fan-out read-only tool execution preserves input order while respecting the concurrency cap;
- aggregate tool-result batch budgeting truncates most over-budget results instead of flooding the next model turn;
- a never-settling custom tool times out and receives an abort signal;
- transient pre-output provider failure fails over to a configured backup provider;
- failure after the first streamed output does not fail over.

### 5. Harden default permission context creation

Changed `src/query/QueryEngine.mjs` so engines that create their own permission context now bind it to the engine `cwd` and honor an explicit `permissionMode` or runtime-config permission mode.

Changed `src/coordinator/swarmRunner.mjs` so `InProcessBackend.spawn()`:

- defaults to `default` permission mode instead of `bypassPermissions`;
- binds the permission context to the spawned agent `cwd`;
- preserves injected `permissionCtx`;
- preserves explicit `permissionMode: 'bypassPermissions'` for intentionally trusted runs;
- accepts omitted config using the same conservative defaults.

### 6. Add an integrated long-session QueryEngine soak regression

Added coverage in `src/query/QueryEngine.test.mjs` for a 90-turn, tool-using session that then continues through a mocked provider/tool turn.

The regression proves:

- old high-output `FileRead` tool results are micro-compacted;
- an over-80-turn transcript is snip-compacted with a stable anchor;
- the agent can continue after compaction and preserve the final assistant answer;
- checkpoint output includes both the new user intent and final answer;
- the test follows the real engine lifecycle by closing the shared memory manager, avoiding Windows temp-directory handle leaks.

## Execution Plan

### Completed in this pass

1. Fix query text aggregation so persisted assistant history matches streamed output.
2. Add a universal per-tool timeout boundary with structured error output.
3. Add focused regression tests for both runtime fixes.
4. Add provider failover fault-injection coverage for backup routing and partial-output safety.
5. Promote the highest-risk core runtime checks into an offline `verify` lane.
6. Tighten default permission context creation in QueryEngine and in-process backend agents.
7. Add a long-session QueryEngine soak regression across tool use, micro/snip compaction, and checkpointing.
8. Record the incremental audit and remaining commercial-readiness gaps.

### Next high-priority work

1. Provider fault-injection quality lane:
   - add optional live-compatible provider matrix execution;
   - persist provider health/cooldown diagnostics in the lane artifact.
2. Stress/soak harness:
   - long-duration provider-backed sessions with repeated tool use, compaction, memory recall, and checkpointing;
   - high read-only fan-out with bounded result budget;
   - memory artifact retention cleanup.
3. Permission and sandbox hardening:
   - continue reviewing destructive writes in multi-agent flows;
   - improve user-visible permission summaries;
   - verify read-only worker clamps.
4. Commercial quality gate:
   - split `verify` into reportable lanes while keeping the existing command;
   - persist logs/artifacts under a quality-run directory;
   - make release mode fail on skipped required live lanes.
5. Encoding cleanup:
   - remove mojibake from functional strings first;
   - then clean comments/docs where practical.

## Verification

Targeted tests:

```text
node --test src\services\tool-orchestration.test.mjs src\query\query.test.mjs
tests 22, pass 22, fail 0

node --test src\proxy\__tests__\proxyStream.test.mjs src\proxy\__tests__\failover.test.mjs
tests 18, pass 18, fail 0

node scripts\runtime-smoke.mjs
tool storm OK
tool timeout OK
provider failover OK
partial output no failover OK
backend permission defaults OK
```

Permission and backend boundary tests:

```text
node --test src\coordinator\swarmRunner.test.mjs src\query\QueryEngine.test.mjs
tests 26, pass 26, fail 0

node --test src\permissions\permissions.test.mjs src\permissions\__tests__\writer-sandbox.test.mjs src\swarm\__tests__\Coordinator.test.mjs src\tools\actor-workflow-tools.test.mjs src\agents\runAgent.test.mjs
tests 84, pass 84, fail 0

node --test src\query\QueryEngine.test.mjs src\compact\__tests__\multiLevelCompact.test.mjs src\compact\__tests__\phase4-fixes.test.mjs src\memory\__tests__\CheckpointManager.test.mjs
tests 40, pass 40, fail 0
```

Full offline suite:

```text
npm test
tests 1744, suites 284, pass 1736, skipped 8, fail 0
```

Release verifier:

```text
npm run verify
[verify] build:tui passed
[verify] syntax checks passed, including runtime-smoke
[verify] test passed: tests 1744, pass 1736, skipped 8, fail 0
[verify] audit found 0 vulnerabilities
[verify] runtime-smoke passed: tool storm, tool timeout, provider failover, partial output no failover, backend permission defaults
[verify] provider-smoke: mock provider stream OK; live provider skipped by config
[verify] install-smoke passed
[verify] pack contains 374 files and no forbidden paths
[verify] all checks passed
```

Verifier note: `local-env-secrets` reported likely real values in the working-tree `.env`. This is a warning only; `.env` is gitignored and the pack check proved it is excluded from the publish artifact.

## Status

This pass improves core runtime reliability but does not close the full commercial-readiness goal. The goal remains active until the full framework audit, implementation plan, code hardening, broad offline tests, live/stress evidence, and release acceptance report all prove the product is ready for market use.
