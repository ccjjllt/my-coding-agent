# Chovy Agent Framework Optimization Notes

This note records the design choices behind the multi-agent, memory, compose, and self-evolution upgrades. It is intentionally implementation-oriented so future changes can preserve the contracts.

## References Reviewed

- `D:/Desktop/MiMo-Code-main`: useful patterns around provider-compatible agent configuration, workflow events, agent modes, and compaction settings.
- `D:/Desktop/cc-haha-main`: useful patterns around Claude-Code-style sidechain agents, `agentID` isolation, task notifications, checkpoint-first context rebuild, and background dream/distill passes.
- High-star open-source scan through GitHub search: `shareAI-lab/learn-claude-code`, `iOfficeAI/AionUi`, `can1357/oh-my-pi`, `affaan-m/ECC`, `thedotmack/claude-mem`, and `colbymchenry/codegraph`. The recurring ideas worth adopting are: explicit workflow phases, persistent memory manifests, local-first context indexes, bounded sub-agent execution, and visible worker notifications.

The implementation below is not a copy of those projects. It adapts the ideas to Chovy's existing ESM modules and test style.

## Implemented Contracts

### Multi-Agent Workflow

- `CoordinatorTool` dispatches batches of worker tasks through `src/swarm/Coordinator.mjs`.
- Read-only tasks run in parallel; write tasks run serially.
- Read-only worker fan-out is bounded by `maxConcurrentWorkers` (default 4), and mixed read/write results are returned in the original input order for stable UI/log correlation.
- Every worker is registered in `ActorRegistry`, writes a transcript under `.claude/memory/actors/<actorId>/transcript.md`, and returns a `<task-notification>` block to the parent.
- Runtime provider/model/session context now flows from `QueryEngine` into tool calls, then into `Coordinator` and `runAgent`, so sub-agents do not silently fall back to an unrelated default model.
- Parent permission context now flows through all sub-agent orchestration paths (`Agent`, `Coordinator`, `Actor`, `Workflow`, `Compose`, forked `Skill`, `SpawnManager`, and workflow agent steps). Sub-agents inherit parent allow/deny/ask/config rules by default instead of starting in `bypassPermissions`; explicit agent `permissionMode` only overrides the mode while keeping inherited rules.
- `SpawnManager` now uses `AbortController` as the single in-flight cancellation source, cleans up controllers after foreground and background runs, and refuses late cancellation requests for terminal actors so completed/failed/cancelled state cannot be rewritten to `cancelling`.
- `runAgentSync()` treats aborted sub-agent streams as explicit error results, so synchronous orchestration paths such as Agent and Compose do not mistake cancellation for an empty successful output.
- `Coordinator` only closes registries it owns; externally injected `ActorRegistry` instances remain under caller lifecycle control.
- Configured agent definitions are loaded once per coordinator instance instead of once per worker, and definition-load failures are reported as failed worker results instead of rejecting the whole batch.
- `ActorTool`, `WorkflowTool`, and background `AgentTool` now share a per-workspace `SpawnManager` while background work is active, so later `status`, `wait`, and `cancel` calls can reach the live actor controller instead of only reading persisted state.
- Background `AgentTool` runs are registered as durable actors with `sessionId:actorId` metadata and transcripts, including custom/configured agent definitions, instead of using an untracked fire-and-forget loop.

### Near-Infinite Context

- `QueryEngine` now carries a real `sessionId` instead of always reading `current`.
- After each completed turn, `_saveCheckpoint()` writes `.claude/memory/sessions/<sessionId>/checkpoint.md` with active intent, current work, recent tools, and turn metadata.
- `ContextRebuilder` injects checkpoint, notes, task progress, global memory, and project memory into the dynamic system prompt budget.
- Project memory is now read from the hash-scoped path used by `MemoryManager` and `DreamManager`: `.claude/memory/projects/<projectHash>/MEMORY.md`, with the older `projects/global/MEMORY.md` path kept as fallback.
- Per-turn selective recall remains separate from rebuilt context, so large memory trees stay on disk and only relevant slices enter the prompt.
- Token estimation is centralized in `src/query/tokenCounter.mjs`; context readers, injectors, rebuilders, session compaction, and compact-engine truncation all use the shared estimator.
- Long context truncation is token-aware instead of character-ratio based, so mixed English/CJK memory and tool output stay within the requested budget more consistently.
- Persistent memory context is invalidated after every completed turn and after successful background Dream runs, so long-lived engines reload new `MemoryWrite`/Dream project memory instead of carrying a stale in-process prompt cache.

### Compose Mode

- `ComposeRun` persists `spec.json/md`, `plan.json/md`, `transcript.md`, and `verify.md` under `.claude/memory/compose/<runId>/`.
- `ComposeTool` now passes the current provider/model and parent messages into per-step sub-agents.
- The intended flow is design-first: produce SPEC, produce DAG PLAN, execute implementation steps, verify acceptance.
- Compose plan output is validated as a bounded DAG before implementation starts: step ids must be unique and safe, dependencies must point to known steps, cycles are structural failures, and plans are capped at seven steps.
- Compose now accepts the parent abort signal across SPEC, PLAN, IMPLEMENT, and VERIFY phases. A cancelled turn stops the design-first pipeline before additional implementation steps can run.

### Dream And Self-Evolution

- `DreamManager` consolidates durable project facts into hash-scoped project memory.
- `DistillManager` mines repeated workflows into reusable assets.
- `QueryEngine` can automatically trigger Dream and Distill in the background via `CHOVY_AUTO_DREAM=1` and `CHOVY_AUTO_DISTILL=1`, or via constructor options in tests/embedding.
- Background triggers publish `dream:auto:*` and `distill:auto:*` events without blocking the user turn.
- Automatic Dream/Distill triggers are guarded per workspace across in-process engines, with configurable minimum intervals and `*:skip` events for duplicate or throttled runs.
- Dream and Distill managers also take workspace file locks before consolidation/distillation writes, preventing concurrent CLI processes from overwriting each other's durable memory outputs.

## Verification Added

- `src/query/QueryEngine.test.mjs` checks session checkpoint persistence and automatic Dream/Distill scheduling.
- `src/query/QueryEngine.test.mjs` also checks automatic Dream deduplication and throttling across engines for the same workspace.
- `src/context/__tests__/ContextRebuilder.test.mjs` checks hash-scoped project memory injection.
- `src/context/__tests__/TokenEstimator.test.mjs` checks the compatibility export stays wired to the shared estimator and token-aware truncation respects budgets.
- `src/compose/__tests__/Compose.test.mjs` checks structural Compose plan failures do not enter implementation.
- `src/agents/agents.test.mjs`, `src/swarm/__tests__/Coordinator.test.mjs`, `src/actor/__tests__/SpawnManager.test.mjs`, and `src/tools/actor-workflow-tools.test.mjs` check sub-agent permission/runtime inheritance across the main orchestration paths.
- `src/agents/agents.test.mjs` checks that aborted synchronous sub-agent runs return explicit error metadata.
- `src/actor/__tests__/SpawnManager.test.mjs` checks late-cancel terminal state protection and in-flight controller cleanup for foreground/background actors.
- `src/swarm/__tests__/Coordinator.test.mjs` checks bounded worker concurrency, input-order result stability, cancellation, injected-registry lifecycle ownership, cached agent-definition loading, and per-worker definition-load failures.
- `src/dream/__tests__/DreamManager.test.mjs` and `src/distill/__tests__/DistillManager.test.mjs` check workspace lock rejection across manager instances.
- Existing `Compose`, `Coordinator`, memory, context, session, and tool tests cover the adjacent integration surfaces.
- `src/tools/actor-workflow-tools.test.mjs` checks background actor control remains live across separate tool calls and that `AgentTool` background mode routes through the tracked actor manager.
- `src/tools/__tests__/TaskTool.test.mjs` checks the task tool awaits persistent task operations and hides terminal tasks unless explicitly requested.
- `src/compose/__tests__/Compose.test.mjs` checks aborted compose runs do not continue into later implementation steps.
- `src/query/QueryEngine.test.mjs` checks persistent-memory prompt caches are invalidated after turn maintenance.

## Operational Notes

- Auto Dream/Distill are disabled by default to avoid unexpected model calls. Enable with environment variables or config-level wiring.
- The memory tree is local-first and markdown-backed, with SQLite/FTS for structured memory search.
- Worker transcripts and compose artifacts are intentionally inspectable, not hidden process state.
