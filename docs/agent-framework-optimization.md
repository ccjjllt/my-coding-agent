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
- Every worker is registered in `ActorRegistry`, writes a transcript under `.claude/memory/actors/<actorId>/transcript.md`, and returns a `<task-notification>` block to the parent.
- Runtime provider/model/session context now flows from `QueryEngine` into tool calls, then into `Coordinator` and `runAgent`, so sub-agents do not silently fall back to an unrelated default model.

### Near-Infinite Context

- `QueryEngine` now carries a real `sessionId` instead of always reading `current`.
- After each completed turn, `_saveCheckpoint()` writes `.claude/memory/sessions/<sessionId>/checkpoint.md` with active intent, current work, recent tools, and turn metadata.
- `ContextRebuilder` injects checkpoint, notes, task progress, global memory, and project memory into the dynamic system prompt budget.
- Project memory is now read from the hash-scoped path used by `MemoryManager` and `DreamManager`: `.claude/memory/projects/<projectHash>/MEMORY.md`, with the older `projects/global/MEMORY.md` path kept as fallback.
- Per-turn selective recall remains separate from rebuilt context, so large memory trees stay on disk and only relevant slices enter the prompt.

### Compose Mode

- `ComposeRun` persists `spec.json/md`, `plan.json/md`, `transcript.md`, and `verify.md` under `.claude/memory/compose/<runId>/`.
- `ComposeTool` now passes the current provider/model and parent messages into per-step sub-agents.
- The intended flow is design-first: produce SPEC, produce DAG PLAN, execute implementation steps, verify acceptance.

### Dream And Self-Evolution

- `DreamManager` consolidates durable project facts into hash-scoped project memory.
- `DistillManager` mines repeated workflows into reusable assets.
- `QueryEngine` can automatically trigger Dream and Distill in the background via `CHOVY_AUTO_DREAM=1` and `CHOVY_AUTO_DISTILL=1`, or via constructor options in tests/embedding.
- Background triggers publish `dream:auto:*` and `distill:auto:*` events without blocking the user turn.

## Verification Added

- `src/query/QueryEngine.test.mjs` checks session checkpoint persistence and automatic Dream/Distill scheduling.
- `src/context/__tests__/ContextRebuilder.test.mjs` checks hash-scoped project memory injection.
- Existing `Compose`, `Coordinator`, memory, context, session, and tool tests cover the adjacent integration surfaces.

## Operational Notes

- Auto Dream/Distill are disabled by default to avoid unexpected model calls. Enable with environment variables or config-level wiring.
- The memory tree is local-first and markdown-backed, with SQLite/FTS for structured memory search.
- Worker transcripts and compose artifacts are intentionally inspectable, not hidden process state.
