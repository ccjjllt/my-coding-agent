[90m[MiMo (OpenAI) / mimo-v2.5-pro / build][0m

[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
子代理权限被拒绝，我直接用工具完成审计。[33m
Tool: Bash[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: Glob[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: Bash[0m
[33m
Tool: Glob[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Read[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
Now I have a thorough picture. Let me compile the full audit report.

---

# Chovy Code -- Test Strategy & Market-Readiness Gate Audit

## 1. Executive Summary

**Current state: 66 test files, 580+ tests passing, `npm run verify` gate exists.** The project has made significant hardening progress (unified protocol parser, cancellation propagation, permission boundaries, install smoke). However, critical gaps remain before market release across 6 dimensions: live provider coverage, failure injection, stress/soak, end-to-end smoke, untested modules, and CI/CD enforcement.

---

## 2. Inventory: What's Tested vs What's Not

### Tested (66 files, ~580 tests)
| Layer | Files | Quality |
|-------|-------|---------|
| Provider resolution & streaming | `providers.test.mjs` (6 tests) | Good: mock OpenAI streaming, multi-tool calls, history replay, config resolution |
| Query engine & event contract | `query.test.mjs`, `event-contract.test.mjs`, `QueryEngine.test.mjs` | Good: event names, field validation, source scanning |
| Agent loop | `agent-loop.test.mjs` (1 test) | **Thin**: only multi-tool dispatch parity |
| Tool orchestration | `tool-orchestration.test.mjs` (2 tests) | **Thin**: only abort-before-start and abort-between-serial |
| Permissions | `permissions.test.mjs` (~25 tests) | Good: wildcard, rules, evaluator, doom loop, symlink escape, deny precedence |
| BashTool | `BashTool.test.mjs` (3 tests) | **Thin**: shell override, basic exec, pre-abort |
| Memory subsystem | 10 test files | Good: store, recall, FTS, checkpoint, integration |
| Context subsystem | 7 test files | Good: rebuilder, overflow, budget, compaction |
| Actor/Swarm | 5 test files | Good: spawn, registry, store, coordinator |
| Task/Goal/Dream/Compose | 12 test files | Good coverage |
| TUI | 4 test files | Moderate |

### Completely Untested Modules (NO test file)

| Module | Risk | Priority |
|--------|------|----------|
| `src/services/retry.mjs` | **P0**: Core resilience logic, 132 lines, zero tests | Critical |
| `src/services/api-client.mjs` | **P1**: Legacy but still imported | High |
| `src/services/system-prompt.mjs` | **P1**: 5-layer prompt builder | High |
| `src/services/conversation-store.mjs` | **P1**: Persistence layer | High |
| `src/services/llmClient.mjs` | **P2**: Legacy wrapper | Medium |
| `src/services/repl.mjs` | **P2**: Interactive REPL | Medium |
| `src/permissions/PermissionEvaluator.mjs` (deep) | **P1**: Only shallow unit tests, no integration with real tools | High |
| `src/permissions/bashPermissions.mjs` | **P1**: Shell command classification, zero tests | High |
| `src/permissions/shellRuleMatching.mjs` | **P1**: Rule matching for bash, zero tests | High |
| `src/permissions/dangerousPatterns.mjs` | **P1**: Security-critical pattern detection | High |
| `src/permissions/denialTracking.mjs` | **P2**: Denial tracking | Medium |
| `src/permissions/classifierDecision.mjs` | **P2**: Decision logging | Medium |
| 38 stub modules (`worktree`, `voice`, `workflow`, `team`, `sync`, `ssh`, `share`, `shell`, `storage`, `state`, `watcher`, `skills`, `hooks`, `coordinator`) | **P3**: WIP stubs, but some are in `src/` | Low (gated by `AGENTS.md` note) |
| `src/tools/` (30+ tool files, only `BashTool.test.mjs` + `tools.test.mjs`) | **P1**: FileWrite, FileEdit, FileRead, Glob, Grep, Agent, WebFetch, WebSearch, LSP, NotebookEdit -- all untested | High |
| `bin/tui.mjs`, `bin/tui.mjs`, `bin/tui.mjs` | **P1**: Entry points, only syntax-checked | High |
| `src/types/messages.mjs` | **P2**: Message factories | Medium |
| `src/system-prompt/builder.mjs` | **P1**: System prompt construction | High |

---

## 3. Gap Analysis by Dimension

### 3.1 End-to-End Smoke Tests

**Current**: `scripts/install-smoke.mjs` verifies `--help` for 4 bins. `scripts/provider-smoke.mjs` does a single mock stream.

**Missing**:
- **No E2E chat smoke**: No test that `agent.mjs run "echo hello"` produces output end-to-end (even with a mock provider)
- **No TUI startup smoke**: `tui.mjs` only syntax-checked, no render test
- **No multi-turn smoke**: No test of tool-use -> tool-result -> next-turn cycle at the CLI level
- **No conversation persistence smoke**: No test that conversations survive a restart

**Recommendation**:
```
P0: scripts/e2e-smoke.mjs -- mock provider, run "agent.mjs run 'list files'", assert output
P1: scripts/tui-smoke.mjs -- spawn TUI, send keystroke, assert screen output
P1: scripts/multi-turn-smoke.mjs -- mock provider returning tool_use, verify full loop
```

### 3.2 Live Provider Matrix

**Current**: `provider-smoke.mjs --live` tests ONE provider at a time, opt-in only.

**Missing**:
- **No matrix test**: No CI job that tests all 7 providers (anthropic, mimo, mimo_anthropic, deepseek, glm, kimi, minimax) in a single run
- **No provider-specific edge case tests**: Each provider has different quirks (Anthropic `tool_use` vs OpenAI `tool_calls`, model name resolution, context window limits)
- **No rate-limit/capacity simulation**: No test of 429/529 retry behavior under real conditions
- **No cross-protocol parity test**: No test that the same prompt produces equivalent results on both `mimo` (OpenAI) and `mimo_anthropic` (Anthropic)

**Recommendation**:
```
P0: scripts/provider-matrix.mjs -- iterate all configured providers, run smoke for each
P1: Test each provider's model name resolution edge cases in unit tests
P1: Add retry.mjs tests with mock 429/529 responses
P2: Cross-protocol parity test (same prompt, same model, different protocols)
```

### 3.3 Stress / Soak Tests

**Current**: `compactEngine.test.mjs` tests large transcript compaction. `ContextRebuilder.test.mjs` tests tight budgets.

**Missing**:
- **No long-session soak**: No test of 100+ turn conversation with tool calls (memory leak detection, context growth)
- **No concurrent sub-agent stress**: No test of 10+ simultaneous sub-agents via `Coordinator`
- **No SQLite memory soak**: `docs/release-readiness.md` explicitly calls this out as missing
- **No token counting accuracy stress**: No test with real large messages to verify token estimation
- **No file I/O stress**: No test of rapid FileRead/FileWrite operations under concurrent access
- **No context compaction under pressure**: No test that compaction triggers correctly when approaching limits

**Recommendation**:
```
P0: test/soak/long-session.test.mjs -- 50+ turns, verify context compaction triggers
P0: test/soak/concurrent-agents.test.mjs -- 10 parallel sub-agents, verify no cross-contamination
P1: test/soak/sqlite-memory.test.mjs -- 1000+ memory entries, verify FTS performance
P1: test/soak/context-pressure.test.mjs -- fill context to 90%, verify graceful degradation
```

### 3.4 Failure Injection

**Current**: Basic abort signal tests in `tool-orchestration.test.mjs` and `BashTool.test.mjs`.

**Missing**:
- **No provider timeout injection**: No test that `createProviderFetch` handles SSE timeouts correctly
- **No malformed SSE injection**: No test of truncated/malformed `data:` lines
- **No tool crash injection**: No test of a tool that throws synchronously, returns null, or hangs
- **No permission bypass injection**: No test attempting to escalate from `auto` to `bypassPermissions`
- **No context overflow injection**: No test of what happens when a single tool result exceeds the context window
- **No concurrent write conflict injection**: No test of two FileWrite tools writing to the same file
- **No API key rotation injection**: No test of behavior when API key changes mid-session
- **No network partition injection**: No test of behavior when fetch returns 0 bytes or connection drops mid-stream

**Recommendation**:
```
P0: test/failure/sse-malformed.test.mjs -- inject bad SSE, verify graceful error
P0: test/failure/tool-crash.test.mjs -- tool throws, returns null, hangs (with timeout)
P0: test/failure/provider-timeout.test.mjs -- mock SSE that never sends data, verify timeout
P1: test/failure/context-overflow.test.mjs -- tool result > context window
P1: test/failure/concurrent-write.test.mjs -- two writes to same file
P1: test/failure/permission-escalation.test.mjs -- attempt bypass from restricted mode
```

### 3.5 Market-Readiness Gates

**Current gates** (`npm run verify`):
- Syntax checks for 3 bins + 2 scripts
- `npm test` (66 files)
- `npm audit --audit-level=moderate`
- Offline provider smoke
- Install-from-tarball smoke
- Package content validation

**Missing gates**:
- **No CI/CD pipeline**: No `.github/workflows/`, no automated verification on push/PR
- **No coverage threshold**: No minimum test coverage enforcement (currently unknown coverage %)
- **No performance baseline**: No benchmark for provider stream latency, tool execution time, or context rebuild time
- **No linter/formatter**: `AGENTS.md` says "No linter/formatter configured" -- no code quality gate
- **No type checking gate**: `tsconfig.json` exists for editor hints only, not enforced
- **No dependency pinning**: `package-lock.json` is in `.gitignore` (from `scripts/verify.mjs` forbidden paths) -- builds are not reproducible
- **No changelog/versioning**: No semantic versioning enforcement, no changelog automation
- **No pre-release tag**: No `npm publish --tag beta` workflow

**Recommendation**:
```
P0: .github/workflows/verify.yml -- run npm run verify on every push/PR
P0: Add c8/nyc coverage to verify gate, set 70% minimum threshold
P1: .github/workflows/release.yml -- automated publish on tag
P1: Add ESLint + Prettier with project conventions
P1: Add performance baseline regression (provider stream < 5s mock, tool exec < 1s)
P2: Add conventional-commits + changelog generation
```

### 3.6 Existing Test Quality Issues

| File | Issue |
|------|-------|
| `agent-loop.test.mjs` | **1 test only**. Missing: max-turns reached, compaction trigger, abort mid-turn, provider error handling, text-only response (no tools) |
| `tool-orchestration.test.mjs` | **2 tests only**. Missing: concurrent batch execution, unknown tool handling, permission denial flow, mixed read/write batching, tool timeout |
| `BashTool.test.mjs` | **3 tests only**. Missing: command timeout, large output truncation, stderr capture, exit code propagation, Windows shell fallback, working directory isolation |
| `providers.test.mjs` | **6 tests, all OpenAI-protocol**. Missing: Anthropic protocol streaming (never tested with mock), error response handling, missing API key error, SSE timeout, chunk timeout |
| `permissions.test.mjs` | Good breadth but missing: `auto` mode classification, `dontAsk` mode, circuit breaker behavior, concurrent permission requests |

---

## 4. Prioritized Action Plan

### Tier 0 -- Gate Blockers (Must-fix before any market release)

| # | Action | Effort | Impact |
|---|--------|--------|--------|
| 1 | **Add CI pipeline** (`.github/workflows/verify.yml`) | 2h | Prevents broken releases |
| 2 | **Add `retry.mjs` tests** (429/529/ECONNRESET/backoff/jitter) | 3h | Core resilience untested |
| 3 | **Add failure injection suite** (SSE malformed, tool crash, provider timeout) | 4h | Production failure modes untested |
| 4 | **Add E2E smoke** (`agent.mjs run` with mock provider) | 2h | No end-to-end verification |
| 5 | **Add live provider matrix** (all 7 providers, CI-opt-in) | 3h | Only 1 provider tested live |
| 6 | **Add coverage threshold** (70% minimum) | 1h | Unknown coverage |

### Tier 1 -- High-Value Hardening (Before claiming "production-ready")

| # | Action | Effort | Impact |
|---|--------|--------|--------|
| 7 | **Expand `agent-loop.test.mjs`** (max-turns, compaction, abort, error, text-only) | 4h | Core loop only has 1 test |
| 8 | **Expand `tool-orchestration.test.mjs`** (concurrent, permission deny, unknown tool, timeout) | 3h | Core orchestration only has 2 tests |
| 9 | **Test bash permissions** (`bashPermissions.mjs`, `shellRuleMatching.mjs`, `dangerousPatterns.mjs`) | 4h | Security-critical, zero tests |
| 10 | **Test tool modules** (FileWrite, FileEdit, FileRead, Glob, Grep, Agent at minimum) | 6h | 30+ tools, only BashTool tested |
| 11 | **Add long-session soak test** (50+ turns, context compaction, memory growth) | 3h | Called out in release-readiness.md |
| 12 | **Add concurrent sub-agent stress** (10+ parallel workers) | 3h | Swarm reliability untested |
| 13 | **Add linter/formatter** (ESLint + Prettier) | 2h | No code quality gate |

### Tier 2 -- Market Differentiators (Before scaling to many users)

| # | Action | Effort | Impact |
|---|--------|--------|--------|
| 14 | **SQLite memory soak** (1000+ entries, FTS performance) | 3h | Memory persistence untested at scale |
| 15 | **TUI startup smoke** (spawn, render, keypress) | 3h | TUI only syntax-checked |
| 16 | **Performance baseline regression** (stream latency, tool exec time) | 3h | No perf guardrails |
| 17 | **Cross-protocol parity test** (mimo OpenAI vs Anthropic) | 2h | Protocol equivalence unproven |
| 18 | **Conversation persistence smoke** | 2h | Restart behavior untested |
| 19 | **Type checking gate** (`tsc --noEmit` via JSDoc) | 2h | Type safety unenforced |

---

## 5. Specific Test Scenarios to Implement

### 5.1 `retry.mjs` (Zero tests today)
```
- 429 with Retry-After header -> delays correctly
- 429 without Retry-After -> exponential backoff
- 529 foreground -> retries up to MAX_529_RETRIES
- 529 background -> does NOT retry
- 500/502/503 -> retries with backoff
- ECONNRESET/ETIMEDOUT/ECONNREFUSED -> retries
- 400/401/403/404 -> does NOT retry
- maxRetries=0 -> throws immediately
- jitter is within 30% of base delay
- onRetry callback fires with correct attempt/delay
```

### 5.2 Failure Injection Suite
```
- SSE stream with no "data: [DONE]" -> timeout or graceful close
- SSE stream with malformed JSON in data line -> skip or error
- Tool.call() throws Error -> tool_result with isError=true
- Tool.call() returns null -> graceful handling
- Tool.call() hangs (never resolves) -> timeout abort
- Provider returns empty choices array -> graceful skip
- Provider returns 401 mid-stream -> error propagation
- Two concurrent FileWrite to same file -> last-write-wins or conflict detection
- Context window exceeded by single tool result -> truncation
```

### 5.3 Live Provider Matrix
```
For each of [mimo, mimo_anthropic, anthropic, deepseek, glm, kimi, minimax]:
  - Smoke: "Reply OK" -> assert contains "OK"
  - Tool use: "List files in current directory" -> assert tool_use event
  - Streaming: verify text_delta events accumulate
  - Error: invalid API key -> assert meaningful error message
  - Rate limit: rapid-fire 5 requests -> verify retry behavior
```

---

## 6. Reference Comparison (Chovy Code / cc-haha)

| Feature | Chovy Code | cc-haha | Chovy Code | Gap |
|---------|-----------|---------|------------|-----|
| Provider matrix tests | Yes (generated SDK) | Yes (provider-aware spawning) | Mock only, 1 live smoke | Need matrix CI |
| Permission queue | Yes | Yes (linked abort) | Basic event emitter | Need queue soak |
| Cancellation propagation | Yes (checkpoint budgets) | Yes (linked controllers) | Recently added, thin tests | Need deeper tests |
| Quality gates | Yes (config migrations) | Yes (operational smoke) | `npm run verify` exists | Need CI enforcement |
| Event contract | Yes (typed surfaces) | Yes | Recently added | Good |
| Sandbox isolation | Yes (plugin hooks) | Yes (mailbox coordination) | None | Future work |
| Coverage enforcement | Unknown | Unknown | None | Need threshold |

---

## 7. Summary

The project has a solid foundation with 66 test files and an automated verification gate. The **highest-risk gaps** are:

1. **`retry.mjs` has zero tests** -- this is the resilience backbone
2. **No failure injection** -- production failure modes are untested
3. **No CI pipeline** -- `npm run verify` exists but isn't enforced
4. **Core modules have paper-thin tests** (agent-loop: 1 test, tool-orchestration: 2 tests, BashTool: 3 tests)
5. **30+ tool modules are completely untested** beyond BashTool
6. **No live provider matrix** -- only 1 provider tested live
7. **No stress/soak tests** -- long sessions, concurrent agents, SQLite memory at scale

The Tier 0 items (CI, retry tests, failure injection, E2E smoke, provider matrix, coverage threshold) should be completed before any market-facing release. Estimated total effort: ~15 hours.[90m
  in:0 / out:0 / ctx:11%
[0m
